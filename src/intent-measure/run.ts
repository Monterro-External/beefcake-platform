/**
 * The intent eval's runner (Spec BCPLA-85 "The eval", BCPLA-99): the phrase
 * set through the intent box's ask, three times, each ask scored and logged to
 * Langfuse as an item of an experiment.
 *
 * Nothing here knows a vendor. The ask and the Langfuse log are passed in, so
 * the whole run is unit-tested with neither; `cli.ts` gives it the live intent
 * engine and a person's own keys.
 */

import type { PlainDate } from '@/domain/dates';
import {
  type Answer,
  type Comparison,
  type DatasetItem,
  type ExpectedOutput,
  type LanguageBar,
  type ModelVersions,
  type MustPassFailure,
  type NamedScore,
  type Phrase,
  type PreviousMeasurement,
  type Scores,
  INTENT_BAR,
  INTENT_DATASET,
  barByLanguage,
  datasetItem,
  expectedOutput,
  namedScores,
  phraseId,
  scoreAnswer,
} from '@/domain/intent-evals';
import type { IntentEngineCall } from '@/integrations';
import type { Role } from '@/lib/session';

// ---------------------------------------------------------------------------
// What the runner needs from Langfuse. The client is BCPLA-98's; the runner
// takes anything of this shape. No call throws: a failure is an outcome, it is
// reported once and the measurement goes on.
// ---------------------------------------------------------------------------

export type Logged<T = object> = ({ readonly ok: true } & T) | { readonly ok: false; readonly message: string };

/** One run of the phrase set: an experiment (Langfuse v4's dataset run). */
export interface Experiment {
  /** One id per run; every item of the run carries it. */
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly datasetId: string;
  readonly metadata: Readonly<Record<string, string>>;
}

/** One ask of one run, as a trace that is an item of the run's experiment. */
export interface ExperimentItem {
  readonly experiment: Experiment;
  /** The dataset item's id: `phraseId()`. */
  readonly itemId: string;
  readonly input: { readonly text: string };
  readonly expectedOutput: ExpectedOutput;
  readonly output: unknown;
  readonly startedAt: Date;
  readonly elapsedMs: number;
  /** The model calls of the ask, in order, for a generation each. */
  readonly calls: readonly MeasuredCall[];
  readonly tags: readonly string[];
  readonly metadata: Readonly<Record<string, string>>;
}

export interface MeasureLog {
  /** Create the dataset if it is missing, upsert every item by its id, and give the dataset's id. */
  upsertDataset(dataset: {
    readonly name: string;
    readonly description: string;
    readonly items: readonly DatasetItem[];
  }): Promise<Logged<{ readonly datasetId: string }>>;
  /** Log the trace with the experiment on its spans, and give the trace's id for the scores. */
  logExperimentItem(item: ExperimentItem): Promise<Logged<{ readonly traceId: string }>>;
  /** A numeric score on a trace. */
  score(score: NamedScore & { readonly traceId: string }): Promise<Logged>;
}

// ---------------------------------------------------------------------------
// The ask
// ---------------------------------------------------------------------------

/** A model call without the typed text, which the ask already carries. */
export type MeasuredCall = Omit<IntentEngineCall, 'text'>;

/** A summary of an intent card, enough to see afterwards why a phrase missed. */
export interface MeasuredCard {
  readonly intentId: string;
  readonly probability: number;
  readonly fields: readonly { readonly id: string; readonly state: string; readonly value: string | null }[];
}

export type AskResult =
  | {
      readonly ok: true;
      readonly answer: Answer;
      readonly cards: readonly MeasuredCard[];
      readonly calls: readonly MeasuredCall[];
    }
  | { readonly ok: false; readonly message: string; readonly calls: readonly MeasuredCall[] };

export type MeasuredAsk = (text: string, role?: Role) => Promise<AskResult>;

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export interface MeasureOptions {
  readonly phrases: readonly Phrase[];
  /** How many times the whole phrase set is asked. The bar needs three. */
  readonly runs?: number;
  readonly ask: MeasuredAsk;
  /** Null measures without Langfuse: the result file only. */
  readonly log: MeasureLog | null;
  readonly versions: ModelVersions;
  /** The day the measurement is dated. */
  readonly day: PlainDate;
  /** The change being measured, such as "Show wording". Goes in the experiment and file names. */
  readonly label?: string;
  readonly now?: () => Date;
  readonly newId?: () => string;
  /** Called after an ask that read typed details: the generative model allows 60 requests a minute. */
  readonly pause?: () => Promise<void>;
  readonly onProgress?: (done: number, total: number) => void;
  /** The latest committed measurement to compare with. Null or left out for a first measurement. */
  readonly previous?: PreviousMeasurement | null;
}

/** One ask of the measurement, as the result file keeps it. */
export interface MeasuredResult {
  /** 1 to `runs`. */
  readonly run: number;
  readonly index: number;
  readonly lang: string;
  readonly kind: Phrase['kind'];
  readonly text: string;
  readonly expect: string | null;
  readonly ok: boolean;
  readonly error: string | null;
  readonly firstCard: string | null;
  readonly cards: readonly MeasuredCard[];
  readonly typed: Answer['typed'];
  /** Null when the intent engine gave no answer. */
  readonly scores: Scores | null;
  /** The decision model's time for the ask's first call: which intent, and every field. */
  readonly decideMs: number | null;
  readonly calls: readonly MeasuredCall[];
  readonly traceId: string | null;
}

export interface Measurement {
  readonly day: PlainDate;
  readonly versions: ModelVersions;
  readonly runs: number;
  readonly label: string;
  readonly phrases: number;
  /** The Langfuse dataset and the experiments the runs were logged as. Null when not logged. */
  readonly langfuse: { readonly dataset: string; readonly experiments: readonly string[] } | null;
  /** What Langfuse refused, each said once. A measurement with warnings is not fully in Langfuse. */
  readonly warnings: readonly string[];
  readonly bar: readonly LanguageBar[];
  readonly meetsBar: boolean;
  readonly mustPass: { readonly phrases: number; readonly failures: readonly MustPassFailure[] };
  readonly comparison: Comparison;
  /** The bar met and every must-pass phrase right. */
  readonly passes: boolean;
  readonly results: readonly MeasuredResult[];
}

const DATASET_DESCRIPTION =
  'The intent box phrase set (tests/intent-phrases/phrases.json), with the expected answer per phrase.';

function firstDecideMs(calls: readonly MeasuredCall[]): number | null {
  return calls.find((call) => call.model === 'decide')?.elapsedMs ?? null;
}

export async function runMeasurement(options: MeasureOptions): Promise<Measurement> {
  const { phrases, ask, log, versions, day } = options;
  const runs = options.runs ?? INTENT_BAR.runs;
  const label = options.label ?? '';
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => crypto.randomUUID().replaceAll('-', ''));

  const warnings: string[] = [];
  const warn = (result: Logged<object>): void => {
    if (!result.ok && !warnings.includes(result.message)) warnings.push(result.message);
  };

  // Without the dataset there is nothing to hang an experiment on: measure on, unlogged.
  let datasetId: string | null = null;
  if (log !== null) {
    const dataset = await log.upsertDataset({
      name: INTENT_DATASET,
      description: DATASET_DESCRIPTION,
      items: phrases.map(datasetItem),
    });
    warn(dataset);
    if (dataset.ok) datasetId = dataset.datasetId;
  }

  const results: MeasuredResult[] = [];
  const experiments: string[] = [];
  const total = runs * phrases.length;
  for (let run = 1; run <= runs; run += 1) {
    const experiment: Experiment | null =
      datasetId === null
        ? null
        : {
            id: newId(),
            name: `${day} ${versions.decide} + ${versions.read}${label === '' ? '' : ` (${label})`} run ${run}`,
            description: `Phrase set, run ${run} of ${runs}.${label === '' ? '' : ` Change measured: ${label}.`}`,
            datasetId,
            metadata: { decideModel: versions.decide, readModel: versions.read, run: String(run) },
          };
    if (experiment !== null) experiments.push(experiment.name);

    for (const [index, phrase] of phrases.entries()) {
      const startedAt = now();
      const asked = await ask(phrase.text);
      const elapsedMs = now().getTime() - startedAt.getTime();
      const scores = asked.ok ? scoreAnswer(phrase, asked.answer) : null;
      const decideMs = firstDecideMs(asked.calls);
      const cards = asked.ok ? asked.cards : [];

      let traceId: string | null = null;
      if (log !== null && experiment !== null) {
        const logged = await log.logExperimentItem({
          experiment,
          itemId: phraseId(phrase),
          input: { text: phrase.text },
          expectedOutput: expectedOutput(phrase),
          output: asked.ok ? { firstCard: asked.answer.firstCard, cards, typed: asked.answer.typed } : { error: asked.message },
          startedAt,
          elapsedMs,
          calls: asked.calls,
          tags: ['intent', 'measurement', phrase.lang, phrase.kind],
          metadata: { lang: phrase.lang, kind: phrase.kind, expect: phrase.expect ?? 'none', run: String(run) },
        });
        warn(logged);
        if (logged.ok) {
          traceId = logged.traceId;
          // An unanswered ask has nothing to score; its trace shows the failure.
          for (const score of scores === null ? [] : namedScores(scores, decideMs)) {
            warn(await log.score({ ...score, traceId }));
          }
        }
      }

      results.push({
        run,
        index,
        lang: phrase.lang,
        kind: phrase.kind,
        text: phrase.text,
        expect: phrase.expect,
        ok: asked.ok,
        error: asked.ok ? null : asked.message,
        firstCard: asked.ok ? asked.answer.firstCard : null,
        cards,
        typed: asked.ok ? asked.answer.typed : [],
        scores,
        decideMs,
        calls: asked.calls,
        traceId,
      });
      options.onProgress?.(results.length, total);
      if (options.pause !== undefined && asked.calls.some((call) => call.model === 'read')) await options.pause();
    }
  }

  const bar = barByLanguage(results, runs);
  return {
    day,
    versions,
    runs,
    label,
    phrases: phrases.length,
    langfuse: experiments.length === 0 ? null : { dataset: INTENT_DATASET, experiments },
    warnings,
    bar,
    meetsBar: bar.length > 0 && bar.every((language) => language.meets),
    mustPass: { phrases: 0, failures: [] },
    comparison: { previous: null, regressions: [], unstable: [], added: [] },
    passes: false,
    results,
  };
}

// ---------------------------------------------------------------------------
// The summary a pull request quotes
// ---------------------------------------------------------------------------

function share(value: number | null): string {
  return value === null ? 'n/a' : `${Math.round(value * 1000) / 10}%`;
}

function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] ?? null;
}

/** The measurement as Markdown: one row per language against the bar, then every miss. */
export function measurementSummary(measurement: Measurement, resultFile: string): string {
  const { versions, results } = measurement;
  const lines = [
    `# Intent engine measurement, ${measurement.day}${measurement.label === '' ? '' : `: ${measurement.label}`}`,
    '',
    `Phrase set: \`tests/intent-phrases/phrases.json\` (${measurement.phrases} phrases), ${measurement.runs} runs through the intent box's ask.`,
    `Models: decision \`${versions.decide}\`, generative \`${versions.read}\`. Raw results: \`${resultFile}\`.`,
    measurement.langfuse === null
      ? 'Not logged to Langfuse.'
      : `Langfuse: dataset \`${measurement.langfuse.dataset}\`, experiments ${measurement.langfuse.experiments.map((name) => `"${name}"`).join(', ')}.`,
    ...measurement.warnings.map((warning) => `Langfuse warning: ${warning}`),
    '',
    `**${measurement.meetsBar ? 'Every language meets the bar.' : 'The bar is not met.'}**`,
    '',
    '| Language | Right intent first (full phrases) | Off-topic or nonsense cards | Wrong cards | Typed details read right | Filled that the text lacks | Unanswered | Decision model p50 / p95 ms | Bar |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const language of measurement.bar) {
    const times = results
      .filter((result) => result.lang === language.lang)
      .flatMap((result) => (result.decideMs === null ? [] : [result.decideMs]))
      .sort((a, b) => a - b);
    lines.push(
      `| ${language.lang} | ${share(language.rightIntent)} | ${language.offTopicCards} | ${share(language.wrongCards)} | ${share(language.typedReadRight)} | ${language.typedFilledWrong} | ${language.failed} | ${percentile(times, 0.5) ?? 'n/a'} / ${percentile(times, 0.95) ?? 'n/a'} | ${language.meets ? 'met' : `not met: ${language.misses.join('; ')}`} |`,
    );
  }

  const misses = results.filter((result) => result.scores === null || result.scores.rightCardDecision === 0);
  const typedMisses = results.filter(
    (result) => result.scores !== null && (result.scores.typedRight < result.scores.typedExpected || result.scores.typedFilledWrong > 0),
  );
  lines.push('', '## Misses', '');
  if (misses.length === 0 && typedMisses.length === 0) lines.push('None.');
  for (const miss of misses) {
    const got = !miss.ok ? `no answer (${miss.error ?? 'unknown'})` : miss.firstCard === null ? 'no card' : `card for \`${miss.firstCard}\``;
    lines.push(`- run ${miss.run}, ${miss.lang}, ${miss.kind}: \`${miss.text}\` expected ${miss.expect === null ? 'no card' : `\`${miss.expect}\``}, got ${got}.`);
  }
  for (const miss of typedMisses) {
    const read = miss.typed.map((detail) => `${detail.field}=${detail.value ?? 'empty'} (${detail.state})`).join(', ');
    lines.push(`- run ${miss.run}, ${miss.lang}: typed details of \`${miss.text}\` read as ${read === '' ? 'nothing' : read}.`);
  }
  return `${lines.join('\n')}\n`;
}
