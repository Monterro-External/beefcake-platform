/**
 * `npm run intent:measure` (Spec BCPLA-85 "The eval", BCPLA-99) with everything
 * a person's keys would reach replaced: the ask, the Langfuse log and the
 * engine are passed in. No network, and the live models are never measured here.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import { tenantScope } from '@/db/repositories/scope';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import type { PlainDate } from '@/domain/dates';
import { type Phrase, phraseId } from '@/domain/intent-evals';
import { INTENT_ASK_TRACE } from '@/domain/intent-log';
import {
  type IntentEngine,
  type LangfuseAnswer,
  type LangfuseRequest,
  createFakeIntentEngine,
  observeIntentEngine,
} from '@/integrations';
import { measuredAsk } from '@/intent-measure/ask';
import { type CliDeps, PHRASES_FILE, latestMeasurement, main, parseArgs } from '@/intent-measure/cli';
import { EXPERIMENT_TRACE, createMeasureLog, measureLog } from '@/intent-measure/log';
import {
  type AskResult,
  type ExperimentItem,
  type MeasureLog,
  type MeasuredAsk,
  type MeasuredCall,
  measurementSummary,
  runMeasurement,
} from '@/intent-measure/run';

const DAY = '2026-12-02' as PlainDate;
const VERSIONS = { decide: 'jev-1.14.0', read: 'deepseek-v4.1-flash-1017' };

const WRITTEN = { source: 'written', split: 'tuning' } as const;
const freeze: Phrase = {
  lang: 'en',
  kind: 'full',
  text: 'freeze anna lind 2 months injury',
  expect: 'freeze-subscription',
  mustPass: true,
  ...WRITTEN,
};
const register: Phrase = {
  lang: 'sv',
  kind: 'full',
  text: 'ny medlem Sara Ek 0701234567',
  expect: 'register-member',
  typed: { name: 'Sara Ek', phone: '0701234567' },
  mustPass: false,
  ...WRITTEN,
};
const pizza: Phrase = { lang: 'en', kind: 'off-topic', text: 'order pizza for the office', expect: null, mustPass: true, ...WRITTEN };
const PHRASES = [freeze, register, pizza];

const decide = (elapsedMs: number): MeasuredCall => ({
  model: 'decide',
  engine: 'test-engine',
  version: VERSIONS.decide,
  ok: true,
  tokens: null,
  elapsedMs,
});
const read: MeasuredCall = { model: 'read', engine: 'test-engine', version: VERSIONS.read, ok: true, tokens: null, elapsedMs: 264 };

/** An ask that gets every phrase right, the way the intent box would answer. */
async function rightAsk(text: string): Promise<AskResult> {
  await Promise.resolve();
  if (text === freeze.text) {
    return { ok: true, answer: { firstCard: 'freeze-subscription', typed: [] }, cards: [], calls: [decide(161)] };
  }
  if (text === register.text) {
    return {
      ok: true,
      answer: {
        firstCard: 'register-member',
        typed: [
          { field: 'name', value: 'Sara Ek', state: 'filled' },
          { field: 'phone', value: '0701234567', state: 'filled' },
        ],
      },
      cards: [],
      calls: [decide(170), read, decide(150)],
    };
  }
  return { ok: true, answer: { firstCard: null, typed: [] }, cards: [], calls: [decide(155)] };
}

interface RecordingLog extends MeasureLog {
  readonly datasets: Parameters<MeasureLog['upsertDataset']>[0][];
  readonly items: ExperimentItem[];
  readonly scores: Parameters<MeasureLog['score']>[0][];
}

function recordingLog(fails: { readonly dataset?: boolean; readonly score?: boolean } = {}): RecordingLog {
  const datasets: RecordingLog['datasets'] = [];
  const items: ExperimentItem[] = [];
  const scores: RecordingLog['scores'] = [];
  return {
    datasets,
    items,
    scores,
    upsertDataset: (dataset) => {
      datasets.push(dataset);
      return Promise.resolve(
        fails.dataset === true ? { ok: false, message: 'Langfuse could not be reached.' } : { ok: true, datasetId: 'ds-1' },
      );
    },
    logExperimentItem: (item) => {
      items.push(item);
      return Promise.resolve({ ok: true, traceId: `trace-${items.length}` });
    },
    score: (score) => {
      scores.push(score);
      return Promise.resolve(
        fails.score === true ? { ok: false, message: 'Langfuse answered 400 to a score.' } : { ok: true },
      );
    },
  };
}

function ids(): () => string {
  let n = 0;
  return () => `exp-${(n += 1)}`;
}

describe('a measurement', () => {
  it('asks the whole phrase set three times and scores every ask', async () => {
    const asked: string[] = [];
    const measurement = await runMeasurement({
      phrases: PHRASES,
      ask: (text) => {
        asked.push(text);
        return rightAsk(text);
      },
      log: null,
      versions: VERSIONS,
      day: DAY,
    });

    expect(asked).toEqual([...PHRASES, ...PHRASES, ...PHRASES].map((phrase) => phrase.text));
    expect(measurement.runs).toBe(3);
    expect(measurement.results.map((result) => result.run)).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3]);
    expect(measurement.results[1]).toMatchObject({
      lang: 'sv',
      text: register.text,
      expect: 'register-member',
      ok: true,
      firstCard: 'register-member',
      scores: { rightIntent: 1, typedExpected: 2, typedRight: 2, typedFilledWrong: 0 },
      // The first decision-model call: which intent. The check of the typed details is not it.
      decideMs: 170,
    });
    expect(measurement.langfuse).toBeNull();
  });

  it('judges each language against the bar', async () => {
    const measurement = await runMeasurement({ phrases: PHRASES, ask: rightAsk, log: null, versions: VERSIONS, day: DAY });
    // Swedish has a full phrase with typed details and nothing wrong; English has no typed detail to measure.
    expect(measurement.bar.map((bar) => [bar.lang, bar.meets, bar.misses])).toEqual([
      ['en', false, ['no typed detail was measured']],
      ['sv', true, []],
    ]);
    expect(measurement.meetsBar).toBe(false);
  });

  it('keeps an unanswered ask as a failure, unscored, and the bar is then not met', async () => {
    const measurement = await runMeasurement({
      phrases: [register],
      ask: () => Promise.resolve({ ok: false, message: 'The decide model was unavailable (HTTP 429).', calls: [] }),
      log: null,
      versions: VERSIONS,
      day: DAY,
    });
    expect(measurement.results[0]).toMatchObject({ ok: false, error: 'The decide model was unavailable (HTTP 429).', scores: null });
    expect(measurement.bar[0]).toMatchObject({ failed: 3, meets: false });
    expect(measurement.meetsBar).toBe(false);
  });

  it('pauses only after an ask that called the generative model', async () => {
    let pauses = 0;
    await runMeasurement({
      phrases: PHRASES,
      runs: 1,
      ask: rightAsk,
      log: null,
      versions: VERSIONS,
      day: DAY,
      pause: () => {
        pauses += 1;
        return Promise.resolve();
      },
    });
    expect(pauses).toBe(1);
  });
});

describe('must-pass phrases and the comparison in a measurement', () => {
  it('fails on a must-pass phrase wrong in one run of three, and names it', async () => {
    let asks = 0;
    const measurement = await runMeasurement({
      phrases: [register, pizza],
      ask: (text) => {
        asks += 1;
        // The fourth ask is the off-topic phrase in run 2.
        if (asks === 4) return Promise.resolve({ ok: true, answer: { firstCard: 'find-member', typed: [] }, cards: [], calls: [] });
        return rightAsk(text);
      },
      log: null,
      versions: VERSIONS,
      day: DAY,
    });
    expect(measurement.mustPass).toEqual({
      phrases: 1,
      failures: [{ lang: 'en', kind: 'off-topic', text: pizza.text, check: 'no-card', wrongRuns: [2] }],
    });
    expect(measurement.passes).toBe(false);
  });

  it('passes only when the bar is met and every must-pass phrase is right', async () => {
    const measurement = await runMeasurement({ phrases: [register], ask: rightAsk, log: null, versions: VERSIONS, day: DAY });
    expect(measurement).toMatchObject({ meetsBar: true, mustPass: { phrases: 0, failures: [] }, passes: true });
  });

  it('compares itself with the previous measurement it is given, phrase by phrase', async () => {
    const before = await runMeasurement({ phrases: [freeze], ask: rightAsk, log: null, versions: VERSIONS, day: DAY });
    const measurement = await runMeasurement({
      phrases: [freeze, pizza],
      ask: async (text) =>
        text === freeze.text ? { ok: true, answer: { firstCard: null, typed: [] }, cards: [], calls: [] } : rightAsk(text),
      log: null,
      versions: VERSIONS,
      day: DAY,
      previous: { file: '2026-12-01-before.json', results: before.results },
    });
    expect(measurement.comparison).toEqual({
      previous: '2026-12-01-before.json',
      regressions: [{ lang: 'en', kind: 'full', text: freeze.text, right: 0, runs: 3 }],
      unstable: [],
      added: [{ lang: 'en', kind: 'off-topic', text: pizza.text, right: 3, runs: 3 }],
    });
  });

  it('is a first measurement when given no previous one', async () => {
    const measurement = await runMeasurement({ phrases: [freeze], ask: rightAsk, log: null, versions: VERSIONS, day: DAY });
    expect(measurement.comparison).toEqual({ previous: null, regressions: [], unstable: [], added: [] });
  });

  it('asks each phrase as the role it names, the owner when it names none', async () => {
    const roles: string[] = [];
    const notAllowed: Phrase = { ...pizza, kind: 'not-allowed', text: 'notice period 60 days', role: 'front_desk' };
    await runMeasurement({
      phrases: [freeze, notAllowed],
      runs: 1,
      ask: (text, role) => {
        roles.push(role ?? 'none');
        return rightAsk(text);
      },
      log: null,
      versions: VERSIONS,
      day: DAY,
    });
    expect(roles).toEqual(['owner', 'front_desk']);
  });

  it('summarises the comparison: regressions, new unstable phrases and phrases added', async () => {
    const before = await runMeasurement({ phrases: [freeze], ask: rightAsk, log: null, versions: VERSIONS, day: DAY });
    let freezes = 0;
    const measurement = await runMeasurement({
      phrases: [freeze, pizza],
      ask: async (text) => {
        if (text !== freeze.text) return rightAsk(text);
        freezes += 1;
        return freezes === 2 ? { ok: true, answer: { firstCard: null, typed: [] }, cards: [], calls: [] } : rightAsk(text);
      },
      log: null,
      versions: VERSIONS,
      day: DAY,
      previous: { file: '2026-12-01-before.json', results: before.results },
    });
    const summary = measurementSummary(measurement, 'now.json');
    expect(summary).toContain('Compared with `2026-12-01-before.json`.');
    expect(summary).toContain('Regressions (right in all runs before, not now):');
    expect(summary).toContain('- en, full: `freeze anna lind 2 months injury`, right in 2 of 3 runs.');
    expect(summary).toContain('Phrases added since: 1.');
    expect(summary).toContain('- en, off-topic: `order pizza for the office`, right in 3 of 3 runs.');
  });
});

describe('a measurement in Langfuse', () => {
  it('upserts the phrases into the dataset intent-phrases once, by phrase id', async () => {
    const log = recordingLog();
    await runMeasurement({ phrases: PHRASES, ask: rightAsk, log, versions: VERSIONS, day: DAY, newId: ids() });

    expect(log.datasets).toHaveLength(1);
    expect(log.datasets[0]?.name).toBe('intent-phrases');
    expect(log.datasets[0]?.items).toEqual([
      {
        id: phraseId(freeze),
        input: { text: freeze.text },
        expectedOutput: { intent: 'freeze-subscription', cardShown: true, typed: {} },
        metadata: { lang: 'en', kind: 'full', mustPass: 'true', source: 'written', split: 'tuning' },
      },
      {
        id: phraseId(register),
        input: { text: register.text },
        expectedOutput: { intent: 'register-member', cardShown: true, typed: { name: 'Sara Ek', phone: '0701234567' } },
        metadata: { lang: 'sv', kind: 'full', mustPass: 'false', source: 'written', split: 'tuning' },
      },
      {
        id: phraseId(pizza),
        input: { text: pizza.text },
        expectedOutput: { intent: null, cardShown: false, typed: {} },
        metadata: { lang: 'en', kind: 'off-topic', mustPass: 'true', source: 'written', split: 'tuning' },
      },
    ]);
  });

  it('logs every ask as an item of its run’s experiment, named by the day, the models and the run', async () => {
    const log = recordingLog();
    const measurement = await runMeasurement({
      phrases: PHRASES,
      ask: rightAsk,
      log,
      versions: VERSIONS,
      day: DAY,
      label: 'Show wording',
      newId: ids(),
    });

    expect(log.items).toHaveLength(9);
    expect(log.items.map((item) => item.experiment.id)).toEqual([
      'exp-1', 'exp-1', 'exp-1', 'exp-2', 'exp-2', 'exp-2', 'exp-3', 'exp-3', 'exp-3',
    ]);
    expect(log.items[4]).toMatchObject({
      experiment: {
        id: 'exp-2',
        name: '2026-12-02 jev-1.14.0 + deepseek-v4.1-flash-1017 (Show wording) run 2',
        datasetId: 'ds-1',
        metadata: { decideModel: 'jev-1.14.0', readModel: 'deepseek-v4.1-flash-1017', run: '2' },
      },
      itemId: phraseId(register),
      input: { text: register.text },
      expectedOutput: { intent: 'register-member', cardShown: true, typed: { name: 'Sara Ek', phone: '0701234567' } },
      output: { firstCard: 'register-member' },
      calls: [decide(170), read, decide(150)],
      metadata: { lang: 'sv', kind: 'full', expect: 'register-member', run: '2' },
    });
    expect(measurement.langfuse).toEqual({
      dataset: 'intent-phrases',
      experiments: [
        '2026-12-02 jev-1.14.0 + deepseek-v4.1-flash-1017 (Show wording) run 1',
        '2026-12-02 jev-1.14.0 + deepseek-v4.1-flash-1017 (Show wording) run 2',
        '2026-12-02 jev-1.14.0 + deepseek-v4.1-flash-1017 (Show wording) run 3',
      ],
    });
    expect(measurement.results[4]?.traceId).toBe('trace-5');
  });

  it('scores each item on its trace: intent, card decision, wrong card, typed details and decision-model time', async () => {
    const log = recordingLog();
    await runMeasurement({ phrases: [register, pizza], runs: 1, ask: rightAsk, log, versions: VERSIONS, day: DAY, newId: ids() });
    expect(log.scores).toEqual([
      { traceId: 'trace-1', name: 'right_intent', value: 1 },
      { traceId: 'trace-1', name: 'right_card_decision', value: 1 },
      { traceId: 'trace-1', name: 'wrong_card', value: 0 },
      { traceId: 'trace-1', name: 'typed_read_right', value: 1 },
      { traceId: 'trace-1', name: 'typed_filled_wrong', value: 0 },
      { traceId: 'trace-1', name: 'decide_ms', value: 170 },
      { traceId: 'trace-2', name: 'right_card_decision', value: 1 },
      { traceId: 'trace-2', name: 'wrong_card', value: 0 },
      { traceId: 'trace-2', name: 'decide_ms', value: 155 },
    ]);
  });

  it('measures on when Langfuse refuses the dataset, and says so once', async () => {
    const log = recordingLog({ dataset: true });
    const measurement = await runMeasurement({ phrases: PHRASES, ask: rightAsk, log, versions: VERSIONS, day: DAY });
    expect(measurement.results).toHaveLength(9);
    expect(log.items).toHaveLength(0);
    expect(measurement.langfuse).toBeNull();
    expect(measurement.warnings).toEqual(['Langfuse could not be reached.']);
  });

  it('reports a refused score once, however many scores it refuses', async () => {
    const log = recordingLog({ score: true });
    const measurement = await runMeasurement({ phrases: PHRASES, ask: rightAsk, log, versions: VERSIONS, day: DAY });
    expect(measurement.warnings).toEqual(['Langfuse answered 400 to a score.']);
    expect(measurement.results.every((result) => result.scores !== null)).toBe(true);
  });
});

describe('the summary a pull request quotes', () => {
  it('says whether the bar is met, per language, and lists every miss', async () => {
    const measurement = await runMeasurement({
      phrases: PHRASES,
      ask: async (text) =>
        text === pizza.text
          ? { ok: true, answer: { firstCard: 'find-member', typed: [] }, cards: [], calls: [decide(155)] }
          : rightAsk(text),
      log: null,
      versions: VERSIONS,
      day: DAY,
    });
    const summary = measurementSummary(measurement, '2026-12-02-jev-1.14.0-deepseek-v4.1-flash-1017.json');
    expect(summary).toContain('# Intent engine measurement, 2026-12-02');
    expect(summary).toContain('decision `jev-1.14.0`, generative `deepseek-v4.1-flash-1017`');
    expect(summary).toContain('**The measurement fails: the bar is not met, and 1 must-pass phrase is wrong.**');
    expect(summary).toMatch(
      /\| sv \| 100% \(43\.9% to 100%\) \| 0 \| 0% \(0% to 56\.1%\) \| 100% \(61% to 100%\) \| 0 \| 0 \| 170 \/ 170 \| \d+ \/ \d+ \| met, not proven \|/,
    );
    expect(summary).toMatch(/\| en \| 100% \(43\.9% to 100%\) \| 3 \| 50% \(18\.8% to 81\.2%\) \| n\/a \| 0 \| 0 \| 155 \/ 161 \| \d+ \/ \d+ \| not met: /);
    expect(summary).toContain(
      '- run 1, en, off-topic: `order pizza for the office` expected no card, got card for `find-member`.',
    );
    expect(summary).toContain('## Must-pass phrases');
    expect(summary).toContain('- en, off-topic: `order pizza for the office` must open no intent card; wrong in runs 1, 2, 3.');
    expect(summary).toContain('## Compared with the last measurement');
    expect(summary).toContain('First measurement: nothing to compare with.');
  });
});

describe('speed and cost in a measurement', () => {
  const PRICES = {
    decide: { currency: 'USD', perMillionTokens: 0.5, placeholder: false },
    read: { currency: 'USD', perMillionTokens: 2, placeholder: true },
  } as const;

  /** Every ask one decision call of 160 ms and 200 tokens; registering also reads, 264 ms and 100 tokens. */
  async function costedAsk(text: string): Promise<AskResult> {
    const right = await rightAsk(text);
    const calls: MeasuredCall[] = [{ ...decide(160), tokens: 200 }];
    if (text === register.text) calls.push({ ...read, tokens: 100 });
    return { ...right, calls };
  }

  it('records each model’s p50 and p95 time and cost per 1,000 asks, with the prices it was given', async () => {
    const measurement = await runMeasurement({ phrases: PHRASES, ask: costedAsk, log: null, versions: VERSIONS, day: DAY, prices: PRICES });
    expect(measurement.prices).toEqual(PRICES);
    expect(measurement.speed[0]).toMatchObject({ model: 'decide', version: 'jev-1.14.0', lang: null, p50Ms: 160, p95Ms: 160 });
    expect(measurement.speed[0]?.costPerThousandAsks).toBeCloseTo(0.1, 10);
    expect(measurement.speed.map((row) => `${row.model} ${row.lang ?? 'all'}`)).toEqual([
      'decide all',
      'decide en',
      'decide sv',
      'read all',
      'read en',
      'read sv',
    ]);
  });

  it('shows time and cost per model and language beside the previous measurement’s, and is checked against no bar', async () => {
    const measurement = await runMeasurement({
      phrases: PHRASES,
      ask: costedAsk,
      log: null,
      versions: VERSIONS,
      day: DAY,
      prices: PRICES,
      previous: {
        file: '2026-11-20-jev-1.13.0-deepseek-v4.1-flash-1017.json',
        results: [],
        speed: [
          {
            model: 'decide',
            version: 'jev-1.13.0',
            lang: null,
            p50Ms: 180,
            p95Ms: 400,
            costPerThousandAsks: 0.12,
            currency: 'USD',
            placeholderPrice: false,
          },
        ],
      },
    });
    const summary = measurementSummary(measurement, 'result.json');
    expect(summary).toContain('## Speed and cost');
    expect(summary).toContain(
      '| Model | Language | p50 ms | p95 ms | Cost per 1,000 asks | Before: p50 ms | Before: p95 ms | Before: cost per 1,000 asks |',
    );
    expect(summary).toContain('| decision `jev-1.14.0` | all | 160 | 160 | 0.1000 USD | 180 | 400 | 0.1200 USD |');
    expect(summary).toContain('| decision `jev-1.14.0` | en | 160 | 160 | 0.1000 USD | n/a | n/a | n/a |');
    expect(summary).toContain('| generative `deepseek-v4.1-flash-1017` | all | 264 | 264 | 0.0667 USD* | n/a | n/a | n/a |');
    expect(summary).toContain('| generative `deepseek-v4.1-flash-1017` | en | n/a | n/a | 0.0000 USD* | n/a | n/a | n/a |');
    expect(summary).toContain('| generative `deepseek-v4.1-flash-1017` | sv | 264 | 264 | 0.2000 USD* | n/a | n/a | n/a |');
    expect(summary).toContain('* A placeholder price, not the vendor’s');
    const at = (heading: string): number => summary.indexOf(heading);
    expect(at('## Compared with the last measurement')).toBeLessThan(at('## Speed and cost'));
    expect(at('## Speed and cost')).toBeLessThan(at('## Misses'));
  });

  it('says n/a for the cost of a model whose version has no price', async () => {
    const measurement = await runMeasurement({ phrases: PHRASES, ask: costedAsk, log: null, versions: VERSIONS, day: DAY });
    expect(measurementSummary(measurement, 'result.json')).toContain(
      '| decision `jev-1.14.0` | all | 160 | 160 | n/a | n/a | n/a | n/a |',
    );
  });
});

// ---------------------------------------------------------------------------
// The command
// ---------------------------------------------------------------------------

describe('npm run intent:measure', () => {
  let out: string;

  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'beefcake-intent-measure-out-'));
  });

  afterAll(() => {
    rmSync(out, { recursive: true, force: true });
  });

  const LIVE = { INTENT_ENGINE: 'live', TYPESAFE_API_KEY: 'ts-test', GRUNDEN_API_KEY: 'gr-test' };

  function deps(overrides: Partial<CliDeps>): CliDeps & { readonly said: string[]; readonly reached: string[] } {
    const said: string[] = [];
    const reached: string[] = [];
    return {
      said,
      reached,
      env: {},
      stdout: () => undefined,
      stderr: (text) => void said.push(text),
      engine: () => {
        reached.push('engine');
        return { ...createFakeIntentEngine(), versions: VERSIONS };
      },
      log: () => {
        reached.push('log');
        return recordingLog();
      },
      ask: () => {
        reached.push('ask');
        return { ask: rightAsk };
      },
      today: () => DAY,
      pause: () => Promise.resolve(),
      ...overrides,
    };
  }

  it('refuses without INTENT_ENGINE=live, says why, and reaches nothing', async () => {
    const run = deps({ env: { TYPESAFE_API_KEY: 'ts-test', GRUNDEN_API_KEY: 'gr-test' } });
    expect(await main(['--out', out], run)).toBe(1);
    expect(run.said.join('')).toContain('Set INTENT_ENGINE=live with your own TYPESAFE_API_KEY and GRUNDEN_API_KEY');
    expect(run.reached).toEqual([]);
  });

  it('refuses with INTENT_ENGINE=live and a key missing', async () => {
    const run = deps({ env: { INTENT_ENGINE: 'live', TYPESAFE_API_KEY: 'ts-test' } });
    expect(await main(['--out', out], run)).toBe(1);
    expect(run.reached).toEqual([]);
  });

  it('refuses without a Langfuse to log to, unless told --no-langfuse, before any model is asked', async () => {
    const run = deps({ env: LIVE, log: () => null });
    expect(await main(['--out', out], run)).toBe(1);
    expect(run.said.join('')).toContain('No Langfuse to log the experiments to.');
    expect(run.reached).toEqual([]);
  });

  it('has a Langfuse log only with all three Langfuse settings', () => {
    const langfuse = { LANGFUSE_BASE_URL: 'https://langfuse.test', LANGFUSE_PUBLIC_KEY: 'pk', LANGFUSE_SECRET_KEY: 'sk' };
    expect(measureLog({ ...LIVE, ...langfuse })).not.toBeNull();
    expect(measureLog({ ...LIVE, LANGFUSE_PUBLIC_KEY: 'pk', LANGFUSE_SECRET_KEY: 'sk' })).toBeNull();
  });

  it('writes the result file named by the day and the model versions, and its summary beside it', async () => {
    const run = deps({ env: LIVE });
    const code = await main(['--out', out, '--runs', '1'], run);

    const file = join(out, '2026-12-02-jev-1.14.0-deepseek-v4.1-flash-1017.json');
    expect(existsSync(file)).toBe(true);
    const written = JSON.parse(readFileSync(file, 'utf8')) as { day: string; versions: unknown; runs: number; results: unknown[] };
    expect(written).toMatchObject({ day: '2026-12-02', versions: VERSIONS, runs: 1 });
    // One result per phrase in the phrase set: BCPLA-104 grew it from 100 phrases.
    const phrases = (JSON.parse(readFileSync(PHRASES_FILE, 'utf8')) as { phrases: unknown[] }).phrases;
    expect(written.results).toHaveLength(phrases.length);
    expect(readFileSync(file.replace(/\.json$/, '.md'), 'utf8')).toContain('# Intent engine measurement, 2026-12-02');
    // One run is not three, so the bar is not met and the exit code says so.
    expect(code).toBe(2);
  });

  it('never overwrites a committed measurement: a second one of the day needs a label', async () => {
    const file = join(out, '2026-12-03-jev-1.14.0-deepseek-v4.1-flash-1017.json');
    writeFileSync(file, 'the baseline');
    const run = deps({ env: LIVE, today: () => '2026-12-03' as PlainDate });
    expect(await main(['--out', out], run)).toBe(1);
    expect(run.said.join('')).toContain('never overwritten');
    expect(run.reached).toEqual(['log', 'engine']);
    expect(readFileSync(file, 'utf8')).toBe('the baseline');

    expect(await main(['--out', out, '--runs', '1', '--label', 'Show wording'], run)).toBe(2);
    expect(existsSync(join(out, '2026-12-03-jev-1.14.0-deepseek-v4.1-flash-1017-show-wording.json'))).toBe(true);
  });

  it('names every must-pass phrase that was wrong and exits non-zero', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-measure-must-pass-'));
    const run = deps({
      env: LIVE,
      ask: () => ({
        ask: (text) =>
          text === 'asdf qwer'
            ? Promise.resolve({ ok: true, answer: { firstCard: 'find-member', typed: [] }, cards: [], calls: [] })
            : rightAsk(text),
      }),
    });
    expect(await main(['--out', dir], run)).toBe(2);
    const said = run.said.join('');
    expect(said).toContain('1 must-pass phrase wrong:');
    expect(said).toContain('en, nonsense: `asdf qwer` must open no intent card; wrong in runs 1, 2, 3.');
    rmSync(dir, { recursive: true, force: true });
  });

  it('measures the deterministic fake with --fake: no keys, no Langfuse, and nothing sent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-measure-fake-'));
    const run = deps({ env: {}, fake: () => (run.reached.push('fake'), createFakeIntentEngine()) });
    const code = await main(['--fake', '--out', dir], run);
    expect(run.reached).toEqual(['fake', 'ask']);
    expect([0, 2]).toContain(code);

    const summary = readFileSync(join(dir, '2026-12-02-fake-fake.md'), 'utf8');
    expect(summary).toMatch(/\| sv \| [\d.]+% \([\d.]+% to [\d.]+%\) \|/);
    expect(summary).toContain('## Must-pass phrases');
    expect(summary).toContain('First measurement: nothing to compare with.');
    rmSync(dir, { recursive: true, force: true });
  });

  it('compares with the latest result in the results folder, skipping files that are not a measurement', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-measure-compare-'));
    const run = deps({ env: {}, fake: () => createFakeIntentEngine() });
    await main(['--fake', '--out', dir, '--runs', '1'], { ...run, today: () => '2026-12-04' as PlainDate });
    await main(['--fake', '--out', dir, '--runs', '1'], { ...run, today: () => '2026-12-05' as PlainDate });
    // The proof of concept's results are a bare list, not a measurement.
    writeFileSync(join(dir, '2026-12-30-langfuse-run.json'), JSON.stringify([{ run: 0, text: 'frys' }]));

    await main(['--fake', '--out', dir, '--runs', '1'], { ...run, today: () => '2026-12-06' as PlainDate });
    const written = JSON.parse(readFileSync(join(dir, '2026-12-06-fake-fake.json'), 'utf8')) as {
      comparison: { previous: string | null };
    };
    expect(written.comparison.previous).toBe('2026-12-05-fake-fake.json');
    expect(readFileSync(join(dir, '2026-12-06-fake-fake.md'), 'utf8')).toContain('Compared with `2026-12-05-fake-fake.json`.');
    rmSync(dir, { recursive: true, force: true });
  });

  it('shows time and cost columns for a run against the fake, and the last run’s figures beside them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-measure-speed-'));
    // Each phrase asked of the engine the command chose, so the fake's own token use reaches the summary.
    const engineAsk = (engine: IntentEngine): { ask: MeasuredAsk } => ({
      ask: async (text) => {
        const calls: MeasuredCall[] = [];
        const observed = observeIntentEngine(engine, ({ text: _text, ...call }) => void calls.push(call));
        await observed.decide({ text, questions: { on_topic: { type: 'yes_no', instructions: 'Is this about the gym?' } } });
        await observed.read({ text, details: { name: 'a name' } });
        return { ok: true, answer: { firstCard: null, typed: [] }, cards: [], calls };
      },
    });
    const run = deps({ env: {}, fake: () => createFakeIntentEngine(), ask: engineAsk });
    await main(['--fake', '--out', dir, '--runs', '1'], { ...run, today: () => '2026-12-04' as PlainDate });
    const first = readFileSync(join(dir, '2026-12-04-fake-fake.md'), 'utf8');
    expect(first).toContain('## Speed and cost');
    expect(first).toMatch(/\| decision `fake` \| all \| \d+ \| \d+ \| \d+\.\d{4} USD\* \| n\/a \| n\/a \| n\/a \|/);
    expect(first).toMatch(/\| generative `fake` \| sv \| (\d+|n\/a) \| (\d+|n\/a) \| \d+\.\d{4} USD\* \|/);
    expect(latestMeasurement(dir)?.speed?.length).toBeGreaterThan(0);

    await main(['--fake', '--out', dir, '--runs', '1'], { ...run, today: () => '2026-12-05' as PlainDate });
    const second = readFileSync(join(dir, '2026-12-05-fake-fake.md'), 'utf8');
    expect(second).toMatch(/\| decision `fake` \| all \| \d+ \| \d+ \| \d+\.\d{4} USD\* \| \d+ \| \d+ \| \d+\.\d{4} USD\* \|/);
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps a measurement of the fake out of the committed results unless told otherwise', () => {
    expect(parseArgs(['--fake'])).toMatchObject({ fake: true, out: 'data/intent-measure-fake', langfuse: false });
    expect(parseArgs([])).toMatchObject({ fake: false, out: 'tests/intent-phrases/results' });
  });

  it('logs a run of the fake to Langfuse only when told --langfuse, and still asks no model', async () => {
    expect(parseArgs(['--langfuse', '--fake'])).toMatchObject({ fake: true, langfuse: true });
    expect(parseArgs(['--fake', '--langfuse', '--no-langfuse'])).toEqual({ error: '--langfuse and --no-langfuse ask for opposite things.' });
    expect(parseArgs(['--langfuse'])).toEqual({ error: '--langfuse is for --fake: a live measurement logs to Langfuse anyway.' });

    const dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-measure-fake-langfuse-'));
    const log = recordingLog();
    const run = deps({ env: {}, log: () => (run.reached.push('log'), log), fake: () => (run.reached.push('fake'), createFakeIntentEngine()) });
    await main(['--fake', '--langfuse', '--out', dir, '--runs', '1'], run);
    expect(run.reached).toEqual(['log', 'fake', 'ask']);
    expect(log.datasets).toHaveLength(1);
    expect(log.items[0]?.experiment.name).toBe('2026-12-02 fake + fake run 1');
    expect(log.scores.length).toBeGreaterThan(0);
    rmSync(dir, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// The ask the command measures: the intent box's own, here with the fake engine
// ---------------------------------------------------------------------------

describe('a phrase through the intent box’s ask', () => {
  let dir: string;
  let connection: Connection;
  let ask: ReturnType<typeof measuredAsk>;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-measure-'));
    const path = join(dir, 'intent-measure.db');
    runMigrations(path);
    connection = openDatabase(path);
    seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-measure-test', scale: SCALES.tiny });
    const puls = (connection.sqlite.prepare('select id from tenants where name = ?').get('Puls Träning') as { id: string }).id;
    ask = measuredAsk({
      scope: tenantScope(puls, { db: connection.db }),
      engine: createFakeIntentEngine(),
      today: PINNED_TODAY,
    });
  });

  afterAll(() => {
    connection.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('gives the first intent card and its typed details as staff would see them', async () => {
    const result = await ask('register new member Tom Reed tom@reed.com');
    expect(result).toMatchObject({
      ok: true,
      answer: {
        firstCard: 'register-member',
        typed: [
          { field: 'name', value: 'Tom Reed', state: 'filled' },
          { field: 'email', value: 'tom@reed.com', state: 'filled' },
          { field: 'phone', value: null, state: 'skeleton' },
        ],
      },
    });
    // Which intent; its fields beside the typed details read out; and the check that the text states them.
    expect(result.calls.map((call) => call.model)).toEqual(['decide', 'decide', 'read', 'decide']);
    expect(result.calls.every((call) => !('text' in call))).toBe(true);
  });

  it('gives no card for off-topic text', async () => {
    expect(await ask('order pizza for the office')).toMatchObject({ ok: true, answer: { firstCard: null, typed: [] } });
  });

  it('starts each ask with its own calls', async () => {
    await ask('register new member Tom Reed tom@reed.com');
    expect((await ask('order pizza for the office')).calls).toHaveLength(1);
  });

  it('asks as the role given: front desk gets no card for changing a setting, which only the owner may do', async () => {
    expect(await ask('change retry attempts to 4', 'owner')).toMatchObject({ answer: { firstCard: 'change-setting' } });
    expect(await ask('change retry attempts to 4', 'front_desk')).toMatchObject({ ok: true, answer: { firstCard: null } });
  });
});

describe('the Langfuse log of a measurement, on the client the log of an ask uses', () => {
  interface Sent {
    readonly method: string;
    readonly path: string;
    readonly body: unknown;
  }

  /** A Langfuse that takes everything, or answers `fails` to one path. */
  function langfuse(fails?: { readonly path: string; readonly answer: LangfuseAnswer }) {
    const sent: Sent[] = [];
    const request: LangfuseRequest = (method, path, body) => {
      sent.push({ method, path, body });
      if (fails !== undefined && path === fails.path) return Promise.resolve(fails.answer);
      return Promise.resolve({ ok: true, status: 200, body: method === 'GET' ? { id: 'ds-9', name: 'intent-phrases' } : null });
    };
    let next = 0;
    const ids = (bytes: number): string => (next += 1).toString(16).padStart(bytes * 2, '0');
    return { sent, log: createMeasureLog(request, ids) };
  }

  const item: ExperimentItem = {
    experiment: { id: 'exp-1', name: 'intent 2026-12-02 run 1', description: 'Run 1 of 3', datasetId: 'ds-9', metadata: { decide: VERSIONS.decide } },
    itemId: phraseId(register),
    input: { text: register.text },
    expectedOutput: { intent: 'register-member', cardShown: true, typed: { name: 'Sara Ek' } },
    output: { firstCard: 'register-member' },
    startedAt: new Date('2026-12-02T09:00:00.000Z'),
    elapsedMs: 600,
    calls: [decide(170), { ...read, ok: false, reason: 'unavailable', status: 429 }],
    tags: ['intent', 'measurement', 'sv', 'full'],
    metadata: { lang: 'sv', run: '1' },
  };

  type Span = { name: string; parentSpanId?: string; spanId: string; traceId: string; attributes: { key: string; value: { stringValue?: string } }[] };
  const spansOf = (body: unknown): Span[] =>
    (body as { resourceSpans: { scopeSpans: { spans: Span[] }[] }[] }).resourceSpans[0]?.scopeSpans[0]?.spans ?? [];
  const attribute = (span: Span | undefined, key: string): string | undefined =>
    span?.attributes.find((a) => a.key === key)?.value.stringValue;

  it('creates the dataset, upserts every item by its id and gives the dataset id back', async () => {
    const { sent, log } = langfuse();
    const items = [freeze, pizza].map((phrase) => ({
      id: phraseId(phrase),
      input: { text: phrase.text },
      expectedOutput: { intent: phrase.expect, cardShown: phrase.expect !== null, typed: {} },
      metadata: { lang: phrase.lang },
    }));
    expect(await log.upsertDataset({ name: 'intent-phrases', description: 'The phrase set', items })).toEqual({
      ok: true,
      datasetId: 'ds-9',
    });
    expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'POST /api/public/v2/datasets',
      'POST /api/public/dataset-items',
      'POST /api/public/dataset-items',
      'GET /api/public/v2/datasets/intent-phrases',
    ]);
    expect(sent[1]?.body).toMatchObject({ datasetName: 'intent-phrases', id: phraseId(freeze), input: { text: freeze.text } });
  });

  it('sends an ask as one trace of the experiment, a generation per model call, never named as an ask is', async () => {
    const { sent, log } = langfuse();
    const logged = await log.logExperimentItem(item);
    expect(logged).toEqual({ ok: true, traceId: '00000000000000000000000000000001' });
    expect(sent[0]?.path).toBe('/api/public/otel/v1/traces');

    const [root, ...generations] = spansOf(sent[0]?.body);
    expect(EXPERIMENT_TRACE).not.toBe(INTENT_ASK_TRACE);
    expect(attribute(root, 'langfuse.trace.name')).toBe(EXPERIMENT_TRACE);
    expect(attribute(root, 'langfuse.experiment.item.id')).toBe(phraseId(register));
    expect(attribute(root, 'langfuse.experiment.item.root_observation_id')).toBe(root?.spanId);
    expect(attribute(root, 'langfuse.experiment.description')).toBe('Run 1 of 3');
    expect(attribute(root, 'langfuse.trace.metadata.lang')).toBe('sv');
    expect(generations.map((span) => span.name)).toEqual(['decide', 'read']);
    for (const span of [root, ...generations]) {
      expect(span?.traceId).toBe('00000000000000000000000000000001');
      expect(attribute(span, 'langfuse.experiment.id')).toBe('exp-1');
      expect(attribute(span, 'langfuse.experiment.dataset.id')).toBe('ds-9');
      expect(attribute(span, 'langfuse.experiment.metadata.decide')).toBe(VERSIONS.decide);
    }
    expect(attribute(generations[1], 'langfuse.observation.status_message')).toBe('unavailable (429)');
    expect(attribute(generations[0], 'langfuse.observation.model.name')).toBe(VERSIONS.decide);
  });

  it('links the trace to its dataset run by the experiment name, the way Langfuse v3 shows a run', async () => {
    const { sent, log } = langfuse();
    await log.logExperimentItem(item);
    expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual(['POST /api/public/otel/v1/traces', 'POST /api/public/dataset-run-items']);
    expect(sent[1]?.body).toEqual({
      runName: 'intent 2026-12-02 run 1 · exp-1',
      runDescription: 'Run 1 of 3',
      metadata: { decide: VERSIONS.decide },
      datasetItemId: phraseId(register),
      traceId: '00000000000000000000000000000001',
    });
    const refused: LangfuseAnswer = { ok: false, message: 'Langfuse answered 404.', status: 404 };
    expect(await langfuse({ path: '/api/public/dataset-run-items', answer: refused }).log.logExperimentItem(item)).toEqual({
      ok: false,
      message: 'Langfuse answered 404.',
    });
  });

  it('keeps two runs with the same name apart by their experiment ids', async () => {
    const { sent, log } = langfuse();
    await log.logExperimentItem({ ...item, experiment: { ...item.experiment, id: '0123456789abcdef' } });
    await log.logExperimentItem({ ...item, experiment: { ...item.experiment, id: 'fedcba9876543210' } });
    const runNames = sent.filter(({ path }) => path === '/api/public/dataset-run-items').map(({ body }) => (body as { runName: string }).runName);
    expect(runNames).toEqual(['intent 2026-12-02 run 1 · 01234567', 'intent 2026-12-02 run 1 · fedcba98']);
  });

  it('sends a score as a number on the trace', async () => {
    const { sent, log } = langfuse();
    expect(await log.score({ traceId: 'trace-1', name: 'right_intent', value: 1 })).toEqual({ ok: true });
    expect(sent[0]).toMatchObject({
      method: 'POST',
      path: '/api/public/scores',
      body: { traceId: 'trace-1', name: 'right_intent', value: 1, dataType: 'NUMERIC' },
    });
  });

  it('answers a failure, and never throws, when Langfuse refuses', async () => {
    const refused: LangfuseAnswer = { ok: false, message: 'Langfuse answered 401.', status: 401 };
    expect(await langfuse({ path: '/api/public/v2/datasets', answer: refused }).log.upsertDataset({ name: 'intent-phrases', description: '', items: [] })).toEqual({
      ok: false,
      message: 'Langfuse answered 401.',
    });
    expect(await langfuse({ path: '/api/public/otel/v1/traces', answer: refused }).log.logExperimentItem(item)).toEqual({
      ok: false,
      message: 'Langfuse answered 401.',
    });
    expect(await langfuse({ path: '/api/public/scores', answer: refused }).log.score({ traceId: 't', name: 'n', value: 0 })).toEqual({
      ok: false,
      message: 'Langfuse answered 401.',
    });
  });
});
