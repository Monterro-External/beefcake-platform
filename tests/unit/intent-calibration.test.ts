/**
 * Calibration, risk against coverage and held-out phrases in the intent
 * measurement (BCPLA-111). Pure functions: asks in, bins, tables and the
 * cut-off out.
 */

import { describe, expect, it } from 'vitest';
import {
  type CalibratedAsk,
  type ReliabilityBin,
  type RiskCoverageRow,
  CUT_OFFS,
  calibratedAsk,
  calibrationByLanguage,
  chooseCutOff,
  expectedCalibrationError,
  heldOutByLanguage,
  reliabilityBins,
  riskCoverage,
  suggestCutOff,
  topIntent,
} from '@/domain/intent-calibration';
import { type Phrase, type Scores, scoreAnswer } from '@/domain/intent-evals';
import { INTENT_QUESTION, ON_TOPIC_QUESTION, intentsFor } from '@/domain/intents';

const RIGHT_SCORES: Scores = {
  rightIntent: 1,
  rightCardDecision: 1,
  wrongCard: 0,
  typedExpected: 0,
  typedRight: 0,
  typedReadRight: null,
  typedFilledWrong: 0,
};

/** An ask whose first intent is `pick` at `probability`; a full phrase expecting `expect` unless told otherwise. */
function ask(overrides: Partial<CalibratedAsk> & { readonly probability?: number; readonly picked?: string | null }): CalibratedAsk {
  const { probability = 0.5, picked = 'freeze-subscription', ...rest } = overrides;
  return {
    lang: 'sv',
    kind: 'full',
    text: `phrase ${Math.random()}`,
    expect: 'freeze-subscription',
    split: 'tuning',
    mustPass: null,
    pick: { intentId: picked, probability },
    typedRight: true,
    filledWrong: false,
    ...rest,
  };
}

function bin(low: number, asks: number, meanProbability: number | null, accuracy: number | null): ReliabilityBin {
  return { low, high: Math.round((low + 0.1) * 10) / 10, asks, meanProbability, accuracy };
}

describe('the first intent the decision model picks', () => {
  const answers = (onTopic: number, probabilities: Record<string, number>) => ({
    [ON_TOPIC_QUESTION]: { type: 'yes_no' as const, probability: onTopic },
    [INTENT_QUESTION]: { type: 'choice' as const, probabilities },
  });

  it('is the most probable intent of the role, with its probability even under appear', () => {
    expect(
      topIntent(intentsFor('owner'), answers(0.9, { 'Freeze a subscription': 0.3, 'Find a member': 0.25, 'End a freeze': 0.1 })),
    ).toEqual({ intentId: 'freeze-subscription', probability: 0.3 });
  });

  it('skips an intent the role may not do, as the intent box does', () => {
    expect(
      topIntent(intentsFor('front_desk'), answers(0.9, { 'Change a setting': 0.8, 'Find a member': 0.15 })),
    ).toEqual({ intentId: 'find-member', probability: 0.15 });
  });

  it('is none when a signpost ranks first, as the intent box then opens no intent card', () => {
    expect(topIntent(intentsFor('owner'), answers(0.9, { 'Book a class': 0.5, 'Find a member': 0.3 }))).toEqual({
      intentId: null,
      probability: 0,
    });
  });

  it('is none when the on-topic check says no: no cut-off would show a card', () => {
    expect(topIntent(intentsFor('owner'), answers(0.2, { 'Freeze a subscription': 0.9 }))).toEqual({
      intentId: null,
      probability: 0,
    });
  });
});

describe('a phrase’s ask as calibration reads it', () => {
  const register: Phrase = {
    lang: 'sv',
    kind: 'full',
    text: 'ny medlem Sara Ek',
    expect: 'register-member',
    typed: { name: 'Sara Ek' },
    mustPass: false,
    source: 'written',
    split: 'held-out',
  };

  it('keeps the split, the must-pass check and whether the typed details came out right', () => {
    const scores = scoreAnswer(register, {
      firstCard: 'register-member',
      typed: [{ field: 'name', value: 'Sara Eklund', state: 'filled' }],
    });
    expect(calibratedAsk(register, { intentId: 'register-member', probability: 0.7 }, scores)).toEqual({
      lang: 'sv',
      kind: 'full',
      text: 'ny medlem Sara Ek',
      expect: 'register-member',
      split: 'held-out',
      mustPass: null,
      pick: { intentId: 'register-member', probability: 0.7 },
      typedRight: false,
      filledWrong: true,
    });
  });

  it('has no pick when the intent engine gave no answer', () => {
    expect(calibratedAsk(register, null, null)).toMatchObject({ pick: null, typedRight: false, filledWrong: false });
  });
});

describe('the reliability diagram', () => {
  it('puts each probability in one of ten bins of 0.1, a probability of 1 in the last', () => {
    const bins = reliabilityBins([
      { probability: 0.05, right: false },
      { probability: 0.42, right: true },
      { probability: 0.48, right: false },
      { probability: 0.5, right: true },
      { probability: 1, right: true },
    ]);
    expect(bins).toHaveLength(10);
    expect(bins[0]).toEqual(bin(0, 1, 0.05, 0));
    expect(bins[4]).toMatchObject({ low: 0.4, high: 0.5, asks: 2, accuracy: 0.5 });
    expect(bins[4]?.meanProbability).toBeCloseTo(0.45, 10);
    expect(bins[5]).toEqual(bin(0.5, 1, 0.5, 1));
    expect(bins[9]).toEqual(bin(0.9, 1, 1, 1));
    expect(bins[2]).toEqual(bin(0.2, 0, null, null));
  });

  it('gives the expected calibration error of a known set of bins, weighted by their asks', () => {
    // 10 asks at 0.9 right 70%, 30 at 0.5 right 50%: (10 × 0.2 + 30 × 0) / 40.
    expect(expectedCalibrationError([bin(0.9, 10, 0.9, 0.7), bin(0.5, 30, 0.5, 0.5), bin(0.1, 0, null, null)])).toBeCloseTo(0.05, 10);
  });

  it('gives an error of zero when every bin is right as often as it is sure', () => {
    expect(expectedCalibrationError([bin(0.6, 5, 0.6, 0.6), bin(0.8, 5, 0.8, 0.8)])).toBe(0);
  });

  it('gives no error when nothing was measured', () => {
    expect(expectedCalibrationError([bin(0, 0, null, null)])).toBeNull();
  });
});

describe('risk against coverage', () => {
  it('runs the cut-offs from 0.20 to 0.90 in steps of 0.05', () => {
    expect(CUT_OFFS).toEqual([0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9]);
  });

  it('counts cards, wrong cards and must-pass phrases at each cut-off, a card showing at exactly the cut-off', () => {
    const asks = [
      ask({ probability: 0.8 }),
      ask({ probability: 0.5, picked: 'find-member' }),
      ask({ kind: 'off-topic', expect: null, mustPass: 'no-card', picked: 'find-member', probability: 0.3, text: 'pizza' }),
      ask({ probability: 0.6, picked: null }),
    ];
    const [low, mid, high] = riskCoverage(asks, [0.3, 0.5, 0.9]);
    expect(low).toEqual({ cutOff: 0.3, asks: 4, cards: 3, wrong: 2, coverage: 0.75, risk: 2 / 3, wrongCards: 0.5, mustPassWrong: 1 });
    expect(mid).toEqual({ cutOff: 0.5, asks: 4, cards: 2, wrong: 1, coverage: 0.5, risk: 0.5, wrongCards: 0.25, mustPassWrong: 0 });
    expect(high).toEqual({ cutOff: 0.9, asks: 4, cards: 0, wrong: 0, coverage: 0, risk: null, wrongCards: 0, mustPassWrong: 0 });
  });

  it('counts a must-pass phrase once however many of its runs are wrong, and an unanswered ask as wrong at every cut-off', () => {
    const pizza = { kind: 'off-topic' as const, expect: null, mustPass: 'no-card' as const, picked: 'find-member', text: 'pizza' };
    const asks = [
      ask({ ...pizza, probability: 0.3 }),
      ask({ ...pizza, probability: 0.35 }),
      ask({ kind: 'nonsense', expect: null, mustPass: 'no-card', text: 'asdf', pick: null }),
    ];
    expect(riskCoverage(asks, [0.2, 0.9]).map((row) => row.mustPassWrong)).toEqual([2, 1]);
  });

  it('holds a must-pass phrase to its own check: no-fill fails only on a card that filled a value the text lacks', () => {
    const noFill = { mustPass: 'no-fill' as const, filledWrong: true, text: 'freeze someone' };
    expect(riskCoverage([ask({ ...noFill, probability: 0.45 })], [0.4, 0.5]).map((row) => row.mustPassWrong)).toEqual([1, 0]);
  });

  it('holds an expected must-pass phrase to its own card with every typed detail right, and its own no card below the cut-off', () => {
    const expected = { mustPass: 'expected' as const, text: 'ny medlem sara ek' };
    const rows = (over: Parameters<typeof ask>[0]) =>
      riskCoverage([ask({ ...expected, probability: 0.45, ...over })], [0.4, 0.5]).map((row) => row.mustPassWrong);
    // Its card at 0.40 with everything right passes; no card at 0.50 for a phrase that expects one fails.
    expect(rows({})).toEqual([0, 1]);
    // Its card, but a typed detail read wrong or a value filled that the text lacks.
    expect(rows({ typedRight: false })).toEqual([1, 1]);
    expect(rows({ filledWrong: true })).toEqual([1, 1]);
    // Another intent's card is wrong; a half-typed phrase may show nothing yet.
    expect(rows({ picked: 'find-member' })).toEqual([1, 1]);
    expect(rows({ kind: 'half-typed' })).toEqual([0, 0]);
  });
});

describe('the suggested cut-off', () => {
  const row = (cutOff: number, wrongCards: number, mustPassWrong = 0): RiskCoverageRow => ({
    cutOff,
    asks: 100,
    cards: 50,
    wrong: Math.round(wrongCards * 100),
    coverage: 0.5,
    risk: wrongCards * 2,
    wrongCards,
    mustPassWrong,
  });

  it('is the lowest cut-off at or under 2% wrong cards with every must-pass phrase right', () => {
    const table = [row(0.2, 0.08, 3), row(0.25, 0.03, 0), row(0.3, 0.015, 1), row(0.35, 0.02, 0), row(0.4, 0.01, 0)];
    expect(suggestCutOff(table)).toBe(0.35);
  });

  it('is none when no cut-off meets both', () => {
    expect(suggestCutOff([row(0.2, 0.05), row(0.9, 0.0, 2)])).toBeNull();
  });

  it('takes another target risk when given one', () => {
    expect(suggestCutOff([row(0.2, 0.05), row(0.25, 0.04)], 0.05)).toBe(0.2);
  });
});

describe('the cut-off chosen on tuning phrases and accepted on held-out phrases', () => {
  const tuning = [ask({ probability: 0.6 }), ask({ probability: 0.45, picked: 'find-member' })];

  it('is set by tuning phrases alone and accepted when the held-out phrases meet the target there too', () => {
    const heldOut = [ask({ split: 'held-out', probability: 0.7 }), ask({ split: 'held-out', probability: 0.3, picked: 'find-member' })];
    const choice = chooseCutOff([...tuning, ...heldOut], { cutOffs: [0.4, 0.5] });
    expect(choice).toMatchObject({ cutOff: 0.5, maxWrongCards: 0.02, accepted: true });
    expect(choice.tuning).toMatchObject({ asks: 2, cards: 1, wrong: 0 });
    expect(choice.heldOut).toMatchObject({ asks: 2, cards: 1, wrong: 0 });
  });

  it('is not accepted when the held-out phrases miss the target at that cut-off, and they never move it', () => {
    const heldOut = [ask({ split: 'held-out', probability: 0.95, picked: 'find-member' })];
    const choice = chooseCutOff([...tuning, ...heldOut], { cutOffs: [0.4, 0.5] });
    expect(choice).toMatchObject({ cutOff: 0.5, accepted: false });
    expect(choice.heldOut).toMatchObject({ asks: 1, wrong: 1, wrongCards: 1 });
  });

  it('is not accepted without a cut-off', () => {
    const choice = chooseCutOff([ask({ probability: 0.9, picked: 'find-member' })], { cutOffs: [0.4, 0.5] });
    expect(choice).toMatchObject({ cutOff: null, tuning: null, heldOut: null, accepted: false });
  });
});

describe('calibration per language', () => {
  it('reads tuning asks only, and bins only asks the on-topic check let through', () => {
    const asks = [
      ask({ lang: 'sv', probability: 0.85 }),
      ask({ lang: 'sv', probability: 0.85, picked: 'find-member' }),
      ask({ lang: 'sv', picked: null, probability: 0, kind: 'off-topic', expect: null }),
      ask({ lang: 'sv', split: 'held-out', probability: 0.15 }),
      ask({ lang: 'en', probability: 0.65 }),
    ];
    const [sv, en] = calibrationByLanguage(asks);
    expect(sv?.lang).toBe('sv');
    expect(sv?.reliability[8]).toEqual(bin(0.8, 2, 0.85, 0.5));
    expect(sv?.reliability.reduce((total, each) => total + each.asks, 0)).toBe(2);
    expect(sv?.ece).toBeCloseTo(0.35, 10);
    expect(sv?.riskCoverage[0]).toMatchObject({ cutOff: 0.2, asks: 3, cards: 2, wrong: 1 });
    // Both 0.85 asks show a card up to 0.85; the held-out ask at 0.15 shows none at 0.90.
    expect(sv?.cutOff).toMatchObject({ cutOff: 0.9, accepted: true, heldOut: { asks: 1, cards: 0 } });
    expect(en?.lang).toBe('en');
    expect(en?.ece).toBeCloseTo(0.35, 10);
  });
});

describe('held-out phrases scored apart', () => {
  it('gives one number per language: the share of held-out asks right, unanswered ones wrong', () => {
    const scores = (right: boolean): Scores => ({ ...RIGHT_SCORES, rightCardDecision: right ? 1 : 0, rightIntent: right ? 1 : 0 });
    const asks = [
      { lang: 'sv', split: 'held-out' as const, scores: scores(true) },
      { lang: 'sv', split: 'held-out' as const, scores: scores(false) },
      { lang: 'sv', split: 'held-out' as const, scores: null },
      { lang: 'sv', split: 'tuning' as const, scores: scores(true) },
      { lang: 'en', split: 'tuning' as const, scores: scores(true) },
    ];
    const [sv, en] = heldOutByLanguage(asks);
    expect(sv).toMatchObject({ lang: 'sv', asks: 3, right: 1, share: 1 / 3 });
    expect(sv?.interval?.low).toBeGreaterThan(0);
    expect(en).toEqual({ lang: 'en', asks: 0, right: 0, share: null, interval: null });
  });
});
