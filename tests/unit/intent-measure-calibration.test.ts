/**
 * Calibration, risk against coverage and held-out phrases in the summary of
 * `npm run intent:measure` (BCPLA-111). The ask is scripted or the intent box's
 * own over the deterministic fake; the live models are never measured here.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
import type { Phrase, PhraseAsk, Scores } from '@/domain/intent-evals';
import { createFakeIntentEngine } from '@/integrations';
import { measuredAsk } from '@/intent-measure/ask';
import { type CliDeps, main } from '@/intent-measure/cli';
import { type AskResult, type MeasuredAsk, measurementSummary, runMeasurement } from '@/intent-measure/run';

const DAY = '2026-12-02' as PlainDate;
const VERSIONS = { decide: 'jev-1.14.0', read: 'deepseek-v4.1-flash-1017' };

const tuning = { source: 'written', split: 'tuning' } as const;
const svFreeze: Phrase = { lang: 'sv', kind: 'full', text: 'frys anna linds medlemskap', expect: 'freeze-subscription', mustPass: true, ...tuning };
const svPizza: Phrase = { lang: 'sv', kind: 'off-topic', text: 'beställ pizza', expect: null, mustPass: true, ...tuning };
const enFreeze: Phrase = { lang: 'en', kind: 'full', text: 'freeze anna lind', expect: 'freeze-subscription', mustPass: true, ...tuning };

/** An answer as the intent box gives it at `appear` 0.40, with the decision model's first intent. */
function answer(intentId: string, probability: number): AskResult {
  const shown = probability >= 0.4;
  return {
    ok: true,
    answer: { firstCard: shown ? intentId : null, typed: [] },
    cards: shown ? [{ intentId, probability, fields: [] }] : [],
    calls: [],
    pick: { intentId, probability },
  } as AskResult;
}

function scripted(picks: Readonly<Record<string, AskResult>>): MeasuredAsk {
  return (text) => Promise.resolve(picks[text] ?? { ok: false, message: 'not scripted', calls: [] });
}

describe('calibration in the summary a pull request quotes', () => {
  it('shows, per language, the reliability diagram with its ECE, risk against coverage and the cut-off', async () => {
    const measurement = await runMeasurement({
      phrases: [svFreeze, svPizza, enFreeze],
      ask: scripted({
        [svFreeze.text]: answer('freeze-subscription', 0.8),
        [svPizza.text]: answer('find-member', 0.3),
        [enFreeze.text]: answer('freeze-subscription', 0.65),
      }),
      log: null,
      versions: VERSIONS,
      day: DAY,
    });
    const summary = measurementSummary(measurement, 'result.json');

    expect(summary).toContain('## Calibration and the cut-off');
    const sv = summary.slice(summary.indexOf('### sv'), summary.indexOf('### en'));
    expect(sv).toContain('6 asks the on-topic check let through. ECE 25%.');
    expect(sv).toContain('| Probability | Asks | Mean probability | Right first intent |');
    expect(sv).toContain('| 0.8 to 0.9 | 3 | 0.80 | 100% |');
    expect(sv).toContain('| 0.3 to 0.4 | 3 | 0.30 | 0% |');
    expect(sv).toContain('| 0.0 to 0.1 | 0 | n/a | n/a |');
    expect(sv).toContain('| Cut-off | Intent cards (coverage) | Wrong of those (risk) | Wrong cards (of all asks) | Must-pass phrases wrong |');
    expect(sv).toContain('| 0.20 | 100% | 50% | 50% | 1 |');
    expect(sv).toContain('| 0.35 | 50% | 0% | 0% | 0 |');
    expect(sv).toContain('| 0.90 | 0% | n/a | 0% | 0 |');
    expect(sv).toContain(
      'Cut-off: 0.35 on tuning phrases (0% wrong cards, every must-pass phrase right); no held-out asks to accept it on.',
    );
    const en = summary.slice(summary.indexOf('### en'));
    expect(en).toContain('ECE 35%.');
  });

  it('says so when no cut-off from 0.20 to 0.90 meets the bar on tuning phrases', async () => {
    const measurement = await runMeasurement({
      phrases: [svPizza],
      ask: scripted({ [svPizza.text]: answer('find-member', 0.95) }),
      log: null,
      versions: VERSIONS,
      day: DAY,
    });
    expect(measurementSummary(measurement, 'result.json')).toContain(
      'Cut-off: none from 0.20 to 0.90 keeps wrong cards at or under 2% with every must-pass phrase right on tuning phrases.',
    );
  });

  it('says a language has no probabilities when its asks carried none', async () => {
    const measurement = await runMeasurement({
      phrases: [enFreeze],
      ask: () => Promise.resolve({ ok: true, answer: { firstCard: 'freeze-subscription', typed: [] }, cards: [], calls: [] }),
      log: null,
      versions: VERSIONS,
      day: DAY,
    });
    expect(measurementSummary(measurement, 'result.json')).toContain("No ask carried the decision model's probabilities.");
  });
});

describe('held-out phrases in a measurement', () => {
  const heldOutPizza: Phrase = { ...svPizza, text: 'boka pizza till kontoret', split: 'held-out' };
  const right: Scores = {
    rightIntent: null,
    rightCardDecision: 1,
    wrongCard: 0,
    typedExpected: 0,
    typedRight: 0,
    typedReadRight: null,
    typedFilledWrong: 0,
  };
  const previous = {
    file: '2026-11-30-jev-1.14.0-deepseek-v4.1-flash-1017.json',
    results: [1, 2, 3].map((run): PhraseAsk => ({ run, lang: 'sv', kind: 'off-topic', text: heldOutPizza.text, scores: right })),
  };

  it('never appear in the per-phrase lists, are scored as one number per language, and still fail a must-pass check', async () => {
    const measurement = await runMeasurement({
      phrases: [svFreeze, heldOutPizza],
      ask: scripted({
        [svFreeze.text]: answer('freeze-subscription', 0.8),
        [heldOutPizza.text]: answer('find-member', 0.6),
      }),
      log: null,
      versions: VERSIONS,
      day: DAY,
      previous,
    });
    const summary = measurementSummary(measurement, 'result.json');

    expect(summary).not.toContain(heldOutPizza.text);
    expect(summary).toContain('1 must-pass phrase is wrong');
    expect(summary).toContain('1 held-out must-pass phrase wrong: not listed.');
    expect(summary).toContain('## Held-out phrases');
    expect(summary).toContain('| Language | Held-out asks right |');
    expect(summary).toContain('| sv | 0% (0% to 56.1%) of 3 |');
    // The cut-off is chosen on tuning phrases and checked on the held-out ones.
    expect(summary).toContain(
      'Cut-off: 0.20 on tuning phrases (0% wrong cards, every must-pass phrase right); held-out at 0.20: 100% wrong cards, 1 must-pass phrase wrong: not accepted.',
    );
  });

  it('keep their split in the result file', async () => {
    const measurement = await runMeasurement({
      phrases: [heldOutPizza],
      ask: scripted({ [heldOutPizza.text]: answer('find-member', 0.6) }),
      log: null,
      versions: VERSIONS,
      day: DAY,
      runs: 1,
    });
    expect(measurement.results[0]).toMatchObject({ split: 'held-out', pick: { intentId: 'find-member', probability: 0.6 } });
  });
});

describe('a run against the fake', () => {
  let dir: string;
  let connection: Connection;
  let ask: MeasuredAsk;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-calibration-'));
    const path = join(dir, 'intent-calibration.db');
    runMigrations(path);
    connection = openDatabase(path);
    seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-calibration-test', scale: SCALES.tiny });
    const puls = (connection.sqlite.prepare('select id from tenants where name = ?').get('Puls Träning') as { id: string }).id;
    ask = measuredAsk({ scope: tenantScope(puls, { db: connection.db }), engine: createFakeIntentEngine(), today: PINNED_TODAY });
  });

  afterAll(() => {
    connection.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('carries the decision model’s first intent and its probability on each ask', async () => {
    const result = await ask('register new member Tom Reed tom@reed.com');
    expect(result).toMatchObject({ ok: true, pick: { intentId: 'register-member' } });
    expect(await ask('order pizza for the office')).toMatchObject({ ok: true, pick: { intentId: null, probability: 0 } });
  });

  it('prints the calibration tables for each language', async () => {
    const out = join(dir, 'out');
    const deps: CliDeps = {
      env: {},
      stdout: () => undefined,
      stderr: () => undefined,
      engine: () => createFakeIntentEngine(),
      log: () => null,
      ask: () => ({ ask }),
      today: () => DAY,
      pause: () => Promise.resolve(),
      fake: () => createFakeIntentEngine(),
    };
    await main(['--fake', '--out', out, '--runs', '1'], deps);
    const summary = readFileSync(join(out, '2026-12-02-fake-fake.md'), 'utf8');
    for (const lang of ['sv', 'no', 'fi', 'da', 'en']) {
      const section = summary.slice(summary.indexOf(`### ${lang}`));
      expect(section).toMatch(/asks the on-topic check let through\. ECE [\d.]+%\./);
      expect(section).toMatch(/\| 0\.20 \| [\d.]+% \| ([\d.]+%|n\/a) \| [\d.]+% \| \d+ \|/);
      expect(section).toMatch(/Cut-off: /);
      expect(summary).toMatch(new RegExp(`\\| ${lang} \\| [\\d.]+% \\([\\d.]+% to [\\d.]+%\\) of \\d+ \\|`));
    }
  }, 60_000);
});
