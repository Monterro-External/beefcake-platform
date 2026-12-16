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
  type Interval,
  type LanguageSignposts,
  type ExpectedOutput,
  type LanguageBar,
  type ModelVersions,
  type MustPassFailure,
  type NamedScore,
  type Phrase,
  type PhraseRef,
  type PreviousMeasurement,
  type Scores,
  INTENT_BAR,
  INTENT_DATASET,
  barByLanguage,
  compareMeasurements,
  isRight,
  datasetItem,
  expectedOutput,
  expectedSignpost,
  expectedView,
  mustPassCheck,
  mustPassFailures,
  namedScores,
  phraseId,
  scoreAnswer,
  signpostsByLanguage,
  viewLinksByLanguage,
} from '@/domain/intent-evals';
import { type ModelPrices, type SpeedAndCost, percentile, speedAndCost } from '@/domain/intent-speed-cost';
import {
  type CutOffRecommendation,
  type HeldOutScore,
  type IntentPick,
  type ViewLinkPick,
  type LanguageCalibration,
  calibratedAsk,
  calibrationByLanguage,
  heldOutByLanguage,
  recommendCutOff,
  viewCalibratedAsk,
} from '@/domain/intent-calibration';
import { calibrationLines, cutOffLines, heldOutLines, heldOutNote } from './calibration-summary';
import { confusedPairs } from '@/domain/intent-descriptions';
import type { IntentEngineCall } from '@/integrations';
import type { IntentRole } from '@/domain/intents';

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
      /** The decision model's first intent for the role and its probability, whatever the cut-off (BCPLA-111). Left out when not known. */
      readonly pick?: IntentPick | null;
      /** The view link the ask would offer and its probability, whatever the view link's cut-off (BCPLA-119). Left out when not known. */
      readonly viewPick?: ViewLinkPick | null;
    }
  | { readonly ok: false; readonly message: string; readonly calls: readonly MeasuredCall[] };

/** One phrase through the intent box, typed by `role`. The owner when left out. */
export type MeasuredAsk = (text: string, role?: IntentRole) => Promise<AskResult>;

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
  /** The price of each model's version, for the cost per 1,000 asks. Unpriced when left out. */
  readonly prices?: ModelPrices;
  /**
   * Measures a candidate version (BCPLA-114): the pinned versions' measurement
   * it is set beside and compared with, in place of `previous`.
   */
  readonly pinned?: PinnedMeasurement;
}

/** The pinned versions' committed measurement a candidate version is set beside (BCPLA-114). */
export interface PinnedMeasurement extends PreviousMeasurement {
  readonly day: string;
  readonly versions: ModelVersions;
  readonly bar: readonly LanguageBar[];
  readonly mustPass: Measurement['mustPass'];
  readonly speed: readonly SpeedAndCost[];
}

/** A measurement of a candidate version: the pinned versions and the pinned measurement beside it. */
export interface CandidateRun {
  readonly pinned: ModelVersions;
  readonly against: Omit<PinnedMeasurement, 'results'>;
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
  readonly split: Phrase['split'];
  /** For a no intent phrase: the signpost, or `something-else`, it should rank first. */
  readonly expectSignpost?: string;
  /** For a view phrase: the view its view link should open. */
  readonly expectView?: string;
  readonly ok: boolean;
  readonly error: string | null;
  readonly firstCard: string | null;
  /** The signpost, or `something-else`, that ranked first. Left out by older result files. */
  readonly signpost?: string | null;
  /** The view the view link opened, null for none. Left out by older result files. */
  readonly view?: string | null;
  readonly cards: readonly MeasuredCard[];
  readonly typed: Answer['typed'];
  /** Null when the intent engine gave no answer. */
  readonly scores: Scores | null;
  /** The decision model's time for the ask's first call: step 1, choosing the intent (ADR-0011). */
  readonly decideMs: number | null;
  /**
   * The whole ask, as staff wait for it: both steps, and the typed details when
   * read. Absent in results written before asking took two steps.
   */
  readonly askMs?: number;
  readonly calls: readonly MeasuredCall[];
  readonly traceId: string | null;
  /** The decision model's first intent and its probability. Null when not known or unanswered. */
  readonly pick: IntentPick | null;
  /** The view link the ask would offer and its probability, whatever its cut-off. Null when not known or unanswered; left out by older result files. */
  readonly viewPick?: ViewLinkPick | null;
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
  /** Per language, the no intent asks that chose their signpost or Something else. Not part of the bar. */
  readonly signposts: readonly LanguageSignposts[];
  /** Per language, the view asks whose view link opened the expected view. Not part of the bar. */
  readonly viewLinks: readonly LanguageSignposts[];
  /** The bar met and every must-pass phrase right. */
  readonly passes: boolean;
  /** The prices the cost was worked out with. */
  readonly prices: ModelPrices;
  /** Each model's p50 and p95 time and cost per 1,000 asks, over every language and per language. Reported, not checked. */
  readonly speed: readonly SpeedAndCost[];
  /** The compared measurement's speed and cost, shown beside these. Empty on a first measurement or one made before BCPLA-103. */
  readonly previousSpeed: readonly SpeedAndCost[];
  /** Set when this measures a candidate version: never the baseline of a later comparison. Null for the pinned versions. */
  readonly candidate: CandidateRun | null;
  /** Per language: the reliability diagram, ECE, risk against coverage and the cut-off, from tuning phrases (BCPLA-111). */
  readonly calibration: readonly LanguageCalibration[];
  /** Per language: the held-out phrases scored apart, as one number. */
  readonly heldOut: readonly HeldOutScore[];
  /** `appear` and the view link's cut-off, as the measurement recommends them (BCPLA-119). */
  readonly cutOffs: readonly CutOffRecommendation[];
  readonly results: readonly MeasuredResult[];
}

const DATASET_DESCRIPTION =
  'The intent box phrase set (tests/intent-phrases/phrases.json), with the expected answer per phrase.';

function firstDecideMs(calls: readonly MeasuredCall[]): number | null {
  return calls.find((call) => call.model === 'decide')?.elapsedMs ?? null;
}

function withoutResults({ results: _results, ...rest }: PinnedMeasurement): CandidateRun['against'] {
  return rest;
}

export async function runMeasurement(options: MeasureOptions): Promise<Measurement> {
  const { phrases, ask, log, versions, day, pinned } = options;
  const previous = pinned ?? options.previous ?? null;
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
    const id = newId();
    // The start of the id keeps two runs with one name on one day apart: in
    // Langfuse's dataset runs, the summary and the result file alike.
    const experiment: Experiment | null =
      datasetId === null
        ? null
        : {
            id,
            name: `${day} ${versions.decide} + ${versions.read}${label === '' ? '' : ` (${label})`} run ${run} · ${id.slice(0, 8)}`,
            description: `Phrase set, run ${run} of ${runs}.${label === '' ? '' : ` Change measured: ${label}.`}`,
            datasetId,
            metadata: { decideModel: versions.decide, readModel: versions.read, run: String(run) },
          };
    if (experiment !== null) experiments.push(experiment.name);

    for (const [index, phrase] of phrases.entries()) {
      const startedAt = now();
      const asked = await ask(phrase.text, phrase.role ?? 'owner');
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
          output: asked.ok
            ? {
                firstCard: asked.answer.firstCard,
                signpost: asked.answer.signpost ?? null,
                view: asked.answer.view ?? null,
                cards,
                typed: asked.answer.typed,
              }
            : { error: asked.message },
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
        split: phrase.split,
        ...(phrase.kind === 'no-intent' ? { expectSignpost: expectedSignpost(phrase) } : {}),
        ...(phrase.kind === 'view' ? { expectView: expectedView(phrase) } : {}),
        ok: asked.ok,
        error: asked.ok ? null : asked.message,
        firstCard: asked.ok ? asked.answer.firstCard : null,
        signpost: asked.ok ? (asked.answer.signpost ?? null) : null,
        view: asked.ok ? (asked.answer.view ?? null) : null,
        cards,
        typed: asked.ok ? asked.answer.typed : [],
        scores,
        decideMs,
        askMs: elapsedMs,
        calls: asked.calls,
        traceId,
        pick: asked.ok ? (asked.pick ?? null) : null,
        viewPick: asked.ok ? (asked.viewPick ?? null) : null,
      });
      options.onProgress?.(results.length, total);
      if (options.pause !== undefined && asked.calls.some((call) => call.model === 'read')) await options.pause();
    }
  }

  // An answered ask without the decision model's probabilities cannot be calibrated; an unanswered one counts as wrong.
  const calibrated = results.flatMap((result) => {
    const phrase = phrases[result.index];
    if (phrase === undefined || (result.ok && result.pick === null)) return [];
    return [calibratedAsk(phrase, result.pick, result.scores)];
  });
  // The view link's cut-off reads the view and no intent asks, by the view the link would open (BCPLA-119).
  // An unanswered one has no must-pass check, so `recommendCutOff` leaves it out.
  const viewCalibrated = results.flatMap((result) => {
    const phrase = phrases[result.index];
    if (phrase === undefined || (result.ok && (result.viewPick ?? null) === null)) return [];
    const ask = viewCalibratedAsk(phrase, result.viewPick ?? null, result.scores);
    return ask === null ? [] : [ask];
  });
  const bar = barByLanguage(results, runs);
  const meetsBar = bar.length > 0 && bar.every((language) => language.meets);
  const prices = options.prices ?? { decide: null, read: null };
  const mustPass = {
    phrases: phrases.filter((phrase) => mustPassCheck(phrase) !== null).length,
    failures: mustPassFailures(phrases, results),
  };
  return {
    day,
    versions,
    runs,
    label,
    phrases: phrases.length,
    langfuse: experiments.length === 0 ? null : { dataset: INTENT_DATASET, experiments },
    warnings,
    bar,
    meetsBar,
    mustPass,
    comparison: compareMeasurements(results, previous),
    signposts: signpostsByLanguage(results),
    viewLinks: viewLinksByLanguage(results),
    passes: meetsBar && mustPass.failures.length === 0,
    prices,
    speed: speedAndCost(results, versions, prices),
    previousSpeed: previous?.speed ?? [],
    candidate: pinned === undefined ? null : { pinned: pinned.versions, against: withoutResults(pinned) },
    calibration: calibrationByLanguage(calibrated),
    heldOut: heldOutByLanguage(results),
    cutOffs: [recommendCutOff('appear', calibrated), recommendCutOff('viewLink', viewCalibrated)],
    results,
  };
}

// ---------------------------------------------------------------------------
// The summary a pull request quotes
// ---------------------------------------------------------------------------

function share(value: number | null): string {
  return value === null ? 'n/a' : `${Math.round(value * 1000) / 10}%`;
}

function rate(value: number | null, interval: Interval | null): string {
  return value === null || interval === null ? share(value) : `${share(value)} (${share(interval.low)} to ${share(interval.high)})`;
}

const MUST = { 'no-card': 'must open no intent card', 'no-fill': 'must fill no value the text lacks', expected: 'must give its expected answer' } as const;

/** A must-pass phrase that was wrong, in one line: which phrase, what it must do, and the runs it did not. */
export function mustPassLine(failure: MustPassFailure): string {
  return `${failure.lang}, ${failure.kind}: \`${failure.text}\` ${MUST[failure.check]}; wrong in runs ${failure.wrongRuns.join(', ')}.`;
}

export function mustPassCount(count: number): string {
  return `${count} must-pass ${count === 1 ? 'phrase' : 'phrases'}`;
}

function verdict(measurement: Measurement): string {
  const wrong = measurement.mustPass.failures.length;
  if (measurement.passes) return 'The measurement passes: every language meets the bar and every must-pass phrase is right.';
  const reasons = [
    ...(measurement.meetsBar ? [] : ['the bar is not met']),
    ...(wrong === 0 ? [] : [`${mustPassCount(wrong)} ${wrong === 1 ? 'is' : 'are'} wrong`]),
  ];
  return `The measurement fails: ${reasons.join(', and ')}.`;
}

const MODEL_NAMES = { decide: 'decision', read: 'generative' } as const;

function barCell(language: LanguageBar | undefined): string {
  if (language === undefined) return 'n/a';
  return language.meets ? `met${language.proven ? '' : ', not proven'}` : `not met: ${language.misses.join('; ')}`;
}

/** The candidate version's result beside the pinned versions' measurement, per language (BCPLA-114). Nothing when this measured the pinned versions. */
function candidateLines(measurement: Measurement): string[] {
  const { candidate, versions } = measurement;
  if (candidate === null) return [];
  const { pinned, against } = candidate;
  const which = (model: keyof ModelVersions): string =>
    versions[model] === pinned[model]
      ? `${MODEL_NAMES[model]} \`${pinned[model]}\`, pinned`
      : `${MODEL_NAMES[model]} \`${versions[model]}\` in place of \`${pinned[model]}\``;
  const lines = [
    '',
    '## Candidate beside the pinned versions',
    '',
    `The candidate: ${which('decide')}; ${which('read')}. Asked for this run only. The intent box only ever asks the pinned versions: switching is a pull request that pins the candidate, with a fresh measurement.`,
    `Pinned measurement: \`${against.file}\`, measured ${against.day}.`,
    '',
    `| Language | Figure | Pinned: decision \`${pinned.decide}\`, generative \`${pinned.read}\` | Candidate: decision \`${versions.decide}\`, generative \`${versions.read}\` |`,
    '|---|---|---|---|',
  ];
  const row = (lang: string, figure: string, before: string, now: string): void => void lines.push(`| ${lang} | ${figure} | ${before} | ${now} |`);
  const wrongIn = (failures: readonly MustPassFailure[], lang: string): number => failures.filter((each) => each.lang === lang).length;
  const regressionsIn = (lang: string): number => measurement.comparison.regressions.filter((each) => each.lang === lang).length;
  const speedRows = (lang: string | null): void => {
    for (const model of ['decide', 'read'] as const) {
      const find = (speed: readonly SpeedAndCost[]) => speed.find((each) => each.model === model && each.lang === lang);
      const before = find(against.speed);
      const now = find(measurement.speed);
      const times = (each: SpeedAndCost | undefined): string => `${each?.p50Ms ?? 'n/a'} / ${each?.p95Ms ?? 'n/a'}`;
      const name = `${MODEL_NAMES[model].charAt(0).toUpperCase()}${MODEL_NAMES[model].slice(1)} model`;
      row(lang ?? 'all', `${name} p50 / p95 ms`, times(before), times(now));
      row(lang ?? 'all', `${name} cost per 1,000 asks`, cost(before), cost(now));
    }
  };

  const { mustPass } = measurement;
  row('all', 'Must-pass phrases wrong', `${against.mustPass.failures.length} of ${against.mustPass.phrases}`, `${mustPass.failures.length} of ${mustPass.phrases}`);
  row('all', 'Regressions against the pinned', 'n/a', String(measurement.comparison.regressions.length));
  speedRows(null);
  const langs = [...new Set([...measurement.bar, ...against.bar].map((language) => language.lang))];
  for (const lang of langs) {
    const before = against.bar.find((language) => language.lang === lang);
    const now = measurement.bar.find((language) => language.lang === lang);
    row(lang, 'Right intent first (full phrases)', rate(before?.rightIntent ?? null, before?.intervals.rightIntent ?? null), rate(now?.rightIntent ?? null, now?.intervals.rightIntent ?? null));
    row(lang, 'Wrong cards', rate(before?.wrongCards ?? null, before?.intervals.wrongCards ?? null), rate(now?.wrongCards ?? null, now?.intervals.wrongCards ?? null));
    row(lang, 'Typed details read right', rate(before?.typedReadRight ?? null, before?.intervals.typedReadRight ?? null), rate(now?.typedReadRight ?? null, now?.intervals.typedReadRight ?? null));
    row(lang, 'Bar', barCell(before), barCell(now));
    row(lang, 'Must-pass phrases wrong', String(wrongIn(against.mustPass.failures, lang)), String(wrongIn(mustPass.failures, lang)));
    row(lang, 'Regressions against the pinned', 'n/a', String(regressionsIn(lang)));
    speedRows(lang);
  }
  if ([...measurement.speed, ...against.speed].some((each) => each.placeholderPrice)) {
    lines.push('', '* A placeholder price, not the vendor’s: that cost only shows the shape of the figure.');
  }
  return lines;
}

function cost(row: Pick<SpeedAndCost, 'costPerThousandAsks' | 'currency' | 'placeholderPrice'> | undefined): string {
  if (row?.costPerThousandAsks === null || row?.costPerThousandAsks === undefined) return 'n/a';
  return `${row.costPerThousandAsks.toFixed(4)} ${row.currency ?? ''}${row.placeholderPrice ? '*' : ''}`;
}

/** Each model's speed and cost, per language, beside the previous measurement's. */
function speedLines(speed: readonly SpeedAndCost[], previous: readonly SpeedAndCost[]): string[] {
  const lines = [
    '',
    '## Speed and cost',
    '',
    "Each model's time per ask (its calls in the ask added up) and its cost per 1,000 asks, from the tokens the vendor reported and the price of the version. Reported, not held to a bar.",
    '',
    '| Model | Language | p50 ms | p95 ms | Cost per 1,000 asks | Before: p50 ms | Before: p95 ms | Before: cost per 1,000 asks |',
    '|---|---|---|---|---|---|---|---|',
  ];
  for (const row of speed) {
    const before = previous.find((each) => each.model === row.model && each.lang === row.lang);
    lines.push(
      `| ${MODEL_NAMES[row.model]} \`${row.version}\` | ${row.lang ?? 'all'} | ${row.p50Ms ?? 'n/a'} | ${row.p95Ms ?? 'n/a'} | ${cost(row)} | ${before?.p50Ms ?? 'n/a'} | ${before?.p95Ms ?? 'n/a'} | ${cost(before)} |`,
    );
  }
  if ([...speed, ...previous].some((row) => row.placeholderPrice)) {
    lines.push('', '* A placeholder price, not the vendor’s: that cost only shows the shape of the figure.');
  }
  return lines;
}

/** The measurement as Markdown: one row per language against the bar, then every miss. */
export function measurementSummary(measurement: Measurement, resultFile: string): string {
  const { versions } = measurement;
  // Held-out phrases are read only to accept a change: none is listed by name (BCPLA-111).
  const heldOut = new Set(measurement.results.filter((result) => result.split === 'held-out').map((result) => phraseId(result)));
  const isHeldOut = (phrase: Pick<Phrase, 'lang' | 'text'>): boolean => heldOut.has(phraseId(phrase));
  const results = measurement.results.filter((result) => !isHeldOut(result));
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
    `**${verdict(measurement)}**`,
    ...candidateLines(measurement),
    '',
    'Each rate with its 95% margin of error (Wilson interval). A language whose interval reaches past the bar is not proven: it needs more phrases, but it is not failed.',
    '',
    '| Language | Right intent first (full phrases) | Cards for text that should open none | Wrong cards | Typed details read right | Filled that the text lacks | Unanswered | Decision model p50 / p95 ms | Ask p50 / p95 ms | Bar |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const language of measurement.bar) {
    const ofLanguage = measurement.results.filter((result) => result.lang === language.lang);
    const times = ofLanguage
      .flatMap((result) => (result.decideMs === null ? [] : [result.decideMs]))
      .sort((a, b) => a - b);
    const askTimes = ofLanguage.flatMap((result) => (result.askMs === undefined ? [] : [result.askMs])).sort((a, b) => a - b);
    lines.push(
      `| ${language.lang} | ${rate(language.rightIntent, language.intervals.rightIntent)} | ${language.offTopicCards} | ${rate(language.wrongCards, language.intervals.wrongCards)} | ${rate(language.typedReadRight, language.intervals.typedReadRight)} | ${language.typedFilledWrong} | ${language.failed} | ${percentile(times, 0.5) ?? 'n/a'} / ${percentile(times, 0.95) ?? 'n/a'} | ${percentile(askTimes, 0.5) ?? 'n/a'} / ${percentile(askTimes, 0.95) ?? 'n/a'} | ${barCell(language)} |`,
    );
  }

  const unproven = measurement.bar.filter((language) => !language.proven);
  if (unproven.length > 0) {
    lines.push('', '## Not proven', '');
    for (const language of unproven) lines.push(`- ${language.lang}: ${language.notProven.join('; ')}.`);
  }

  lines.push('', '## Must-pass phrases', '');
  const { failures } = measurement.mustPass;
  const heldOutFailures = failures.filter(isHeldOut).length;
  if (failures.length === 0) lines.push(`All ${measurement.mustPass.phrases} must-pass phrases were right in every run.`);
  else {
    lines.push(`${mustPassCount(failures.length)} wrong, of ${measurement.mustPass.phrases}:`, '');
    for (const failure of failures.filter((each) => !isHeldOut(each))) lines.push(`- ${mustPassLine(failure)}`);
    if (heldOutFailures > 0) {
      lines.push(`- ${heldOutFailures} held-out must-pass ${heldOutFailures === 1 ? 'phrase' : 'phrases'} wrong: not listed.`);
    }
  }

  lines.push('', '## Compared with the last measurement', '');
  const { comparison } = measurement;
  if (comparison.previous === null) lines.push('First measurement: nothing to compare with.');
  else lines.push(`Compared with \`${comparison.previous}\`.`);
  const refs = (title: string, all: readonly PhraseRef[]): void => {
    const list = all.filter((ref) => !isHeldOut(ref));
    lines.push('', list.length === 0 ? `${title} none.` : `${title}`);
    for (const ref of list) lines.push(`- ${ref.lang}, ${ref.kind}: \`${ref.text}\`, right in ${ref.right} of ${ref.runs} runs.`);
    lines.push(...heldOutNote(all.length - list.length));
  };
  if (comparison.previous !== null) refs('Regressions (right in all runs before, not now):', comparison.regressions);
  refs(comparison.previous === null ? 'Unstable phrases:' : 'New unstable phrases:', comparison.unstable);
  if (comparison.previous !== null) {
    refs(comparison.added.length === 0 ? 'Phrases added since:' : `Phrases added since: ${comparison.added.length}.`, comparison.added);
  }

  lines.push(...speedLines(measurement.speed, measurement.previousSpeed));
  lines.push(
    ...calibrationLines(
      measurement.bar.map((language) => language.lang),
      measurement.calibration,
    ),
    ...heldOutLines(measurement.heldOut),
    ...cutOffLines(measurement.cutOffs),
  );

  lines.push('', '## Signposts and Something else', '');
  if (measurement.signposts.length === 0) lines.push('No phrase of the kind no intent was measured.');
  else {
    lines.push('Asks of the no intent phrases that ranked their signpost, or Something else, first. Not part of the bar.', '');
    for (const language of measurement.signposts) {
      lines.push(`- ${language.lang}: ${language.right} of ${language.asks}.`);
    }
  }

  lines.push('', '## View links', '');
  if (measurement.viewLinks.length === 0) lines.push('No phrase of the kind view was measured.');
  else {
    lines.push('Asks of the view phrases whose view link opened their view. Not part of the bar.', '');
    for (const language of measurement.viewLinks) lines.push(`- ${language.lang}: ${language.right} of ${language.asks}.`);
  }

  // Which entries the decision model took for one another: where a description needs "Not this task" (BCPLA-113).
  lines.push('', '## Confused pairs', '');
  const confused = confusedPairs(measurement.results);
  if (confused.length === 0) lines.push('No tuning ask opened another entry than the one it asks for.');
  else {
    lines.push('Tuning asks whose first intent card or signpost was another entry than expected.', '');
    for (const pair of confused) lines.push(`- \`${pair.expected}\` taken for \`${pair.got}\`: ${pair.asks} ${pair.asks === 1 ? 'ask' : 'asks'}.`);
  }

  const misses = results.filter(
    (result) =>
      result.scores === null ||
      result.scores.rightCardDecision === 0 ||
      result.scores.rightSignpost === 0 ||
      result.scores.rightView === 0,
  );
  const typedMisses = results.filter(
    (result) => result.scores !== null && (result.scores.typedRight < result.scores.typedExpected || result.scores.typedFilledWrong > 0),
  );
  lines.push('', '## Misses', '');
  if (misses.length === 0 && typedMisses.length === 0) lines.push('None.');
  const heldOutMisses = measurement.results.filter(
    (result) => isHeldOut(result) && !isRight(result.scores),
  ).length;
  for (const miss of misses) {
    if (miss.scores?.rightCardDecision === 1 && miss.scores.rightView === 0) {
      // No card, as it should, but not its view link.
      const got = miss.view === null || miss.view === undefined ? 'no view link' : `\`${miss.view}\``;
      lines.push(`- run ${miss.run}, ${miss.lang}, ${miss.kind}: \`${miss.text}\` expected view link \`${miss.expectView ?? 'its view'}\`, got ${got}.`);
      continue;
    }
    if (miss.scores?.rightCardDecision === 1) {
      // No card, as it should, but not its signpost.
      const expected = miss.expectSignpost === undefined ? 'its signpost' : `signpost \`${miss.expectSignpost}\``;
      const got = miss.signpost === null || miss.signpost === undefined ? 'no signpost' : `\`${miss.signpost}\``;
      lines.push(`- run ${miss.run}, ${miss.lang}, ${miss.kind}: \`${miss.text}\` expected ${expected}, got ${got}.`);
      continue;
    }
    const got = !miss.ok ? `no answer (${miss.error ?? 'unknown'})` : miss.firstCard === null ? 'no card' : `card for \`${miss.firstCard}\``;
    lines.push(`- run ${miss.run}, ${miss.lang}, ${miss.kind}: \`${miss.text}\` expected ${miss.expect === null ? 'no card' : `\`${miss.expect}\``}, got ${got}.`);
  }
  for (const miss of typedMisses) {
    const read = miss.typed.map((detail) => `${detail.field}=${detail.value ?? 'empty'} (${detail.state})`).join(', ');
    lines.push(`- run ${miss.run}, ${miss.lang}: typed details of \`${miss.text}\` read as ${read === '' ? 'nothing' : read}.`);
  }
  lines.push(...heldOutNote(heldOutMisses, 'asks'));
  return `${lines.join('\n')}\n`;
}
