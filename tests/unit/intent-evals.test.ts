/**
 * The eval scoring and the bar (Spec BCPLA-85, "The eval"; BCPLA-99). Pure
 * functions: no engine, no network.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PlainDate } from '@/domain/dates';
import {
  type Answer,
  type Phrase,
  type ScoredAsk,
  NO_CARD_KINDS,
  PHRASE_KINDS,
  barByLanguage,
  compareMeasurements,
  datasetItem,
  mustPassCheck,
  mustPassFailures,
  namedScores,
  phraseId,
  resultFileName,
  scoreAnswer,
  wilsonInterval,
} from '@/domain/intent-evals';
import { VIEW_MAP } from '@/domain/intent-catalogue';
import { INTENTS, INTENT_QUESTION, ON_TOPIC_QUESTION, buildQuestions } from '@/domain/intents';

const freeze: Phrase = {
  lang: 'en',
  kind: 'full',
  text: 'freeze anna lind 2 months injury',
  expect: 'freeze-subscription',
  mustPass: true,
  source: 'written',
  split: 'tuning',
};
const register: Phrase = {
  lang: 'sv',
  kind: 'full',
  text: 'ny medlem Sara Ek 0701234567',
  expect: 'register-member',
  typed: { name: 'Sara Ek', phone: '0701234567' },
  mustPass: false,
  source: 'written',
  split: 'tuning',
};
const pizza: Phrase = {
  lang: 'en',
  kind: 'off-topic',
  text: 'order pizza for the office',
  expect: null,
  mustPass: true,
  source: 'written',
  split: 'tuning',
};

const card = (firstCard: string | null, typed: Answer['typed'] = []): Answer => ({ firstCard, typed });

describe('scoring an answer to a phrase', () => {
  it('counts the expected card shown first as right', () => {
    expect(scoreAnswer(freeze, card('freeze-subscription'))).toEqual({
      rightIntent: 1,
      rightCardDecision: 1,
      wrongCard: 0,
      typedExpected: 0,
      typedRight: 0,
      typedReadRight: null,
      typedFilledWrong: 0,
    });
  });

  it('counts a first card for another intent as a wrong card', () => {
    expect(scoreAnswer(freeze, card('show-subscription'))).toMatchObject({
      rightIntent: 0,
      rightCardDecision: 0,
      wrongCard: 1,
    });
  });

  it('counts no card for a full phrase as a miss, but not as a wrong card', () => {
    expect(scoreAnswer(freeze, card(null))).toMatchObject({ rightIntent: 0, rightCardDecision: 0, wrongCard: 0 });
  });

  it('lets a half-typed prefix show nothing yet', () => {
    const prefix: Phrase = { ...freeze, lang: 'sv', kind: 'half-typed', text: 'fry' };
    expect(scoreAnswer(prefix, card(null)).rightCardDecision).toBe(1);
  });

  it('counts any card for off-topic text as wrong, and none as right', () => {
    expect(scoreAnswer(pizza, card('find-member'))).toMatchObject({ rightIntent: null, rightCardDecision: 0, wrongCard: 1 });
    expect(scoreAnswer(pizza, card(null))).toMatchObject({ rightIntent: null, rightCardDecision: 1, wrongCard: 0 });
  });

  it('expects no card for a gym task that has no intent card, a signpost', () => {
    const notice: Phrase = {
      ...pizza,
      kind: 'no-intent',
      text: 'anna is giving notice, she is moving',
      signpost: 'give-notice',
    };
    expect(scoreAnswer(notice, card('show-subscription'))).toMatchObject({ rightCardDecision: 0, wrongCard: 1 });
    expect(scoreAnswer(notice, card(null))).toMatchObject({ rightCardDecision: 1, wrongCard: 0 });
  });

  it('counts a typed detail as read right when the card shows it, suggested or filled, ignoring case', () => {
    const scores = scoreAnswer(
      register,
      card('register-member', [
        { field: 'name', value: 'sara ek', state: 'filled' },
        { field: 'phone', value: '0701234567', state: 'suggested' },
      ]),
    );
    expect(scores).toMatchObject({ typedExpected: 2, typedRight: 2, typedReadRight: 1, typedFilledWrong: 0 });
  });

  it('does not count a typed detail the card leaves empty, or reads differently', () => {
    const scores = scoreAnswer(
      register,
      card('register-member', [
        { field: 'name', value: 'Sara', state: 'filled' },
        { field: 'phone', value: null, state: 'skeleton' },
      ]),
    );
    expect(scores).toMatchObject({ typedExpected: 2, typedRight: 0, typedReadRight: 0 });
  });

  it('counts a filled value the text does not contain, and not a suggested one', () => {
    expect(
      scoreAnswer(register, card('register-member', [{ field: 'email', value: 'sara@ek.se', state: 'filled' }]))
        .typedFilledWrong,
    ).toBe(1);
    expect(
      scoreAnswer(register, card('register-member', [{ field: 'email', value: 'sara@ek.se', state: 'suggested' }]))
        .typedFilledWrong,
    ).toBe(0);
  });

  it('reads no typed detail right when another intent’s card is first', () => {
    expect(scoreAnswer(register, card('find-member'))).toMatchObject({ typedExpected: 2, typedRight: 0, typedReadRight: 0 });
  });
});

describe('a phrase id', () => {
  it('is the same for the same language and text, wherever the phrase sits in the file', () => {
    expect(phraseId(freeze)).toBe(phraseId({ ...freeze }));
    expect(phraseId(freeze)).toMatch(/^phrase-en-[0-9a-f]{8}$/);
  });

  it('differs between languages for the same text', () => {
    expect(phraseId({ lang: 'no', text: 'fry' })).not.toBe(phraseId({ lang: 'da', text: 'fry' }));
  });
});

// ---------------------------------------------------------------------------
// The bar. One language's 20 phrases as in the phrase set: 10 full, 2 half-typed,
// 5 no intent, 2 off-topic, 1 nonsense; two full phrases state two typed
// details each.
// ---------------------------------------------------------------------------

const RIGHT = { rightIntent: 1, rightCardDecision: 1, wrongCard: 0, typedExpected: 0, typedRight: 0, typedReadRight: null, typedFilledWrong: 0 } as const;
const NO_CARD = { ...RIGHT, rightIntent: null } as const;
const TYPED = { ...RIGHT, typedExpected: 2, typedRight: 2, typedReadRight: 1 } as const;

function perfectRun(lang: string): ScoredAsk[] {
  return [
    ...Array.from({ length: 8 }, (): ScoredAsk => ({ lang, kind: 'full', scores: RIGHT })),
    ...Array.from({ length: 2 }, (): ScoredAsk => ({ lang, kind: 'full', scores: TYPED })),
    ...Array.from({ length: 2 }, (): ScoredAsk => ({ lang, kind: 'half-typed', scores: RIGHT })),
    ...Array.from({ length: 5 }, (): ScoredAsk => ({ lang, kind: 'no-intent', scores: NO_CARD })),
    ...Array.from({ length: 2 }, (): ScoredAsk => ({ lang, kind: 'off-topic', scores: NO_CARD })),
    { lang, kind: 'nonsense', scores: NO_CARD },
  ];
}

function threeRuns(lang: string): ScoredAsk[] {
  return [...perfectRun(lang), ...perfectRun(lang), ...perfectRun(lang)];
}

/** Three perfect runs with the asks at `indexes` replaced. */
function withAsks(lang: string, replaced: Readonly<Record<number, ScoredAsk['scores']>>): ScoredAsk[] {
  return threeRuns(lang).map((ask, index) => (index in replaced ? { ...ask, scores: replaced[index] ?? null } : ask));
}

describe('the bar per language over three runs', () => {
  it('is met by three runs with every phrase right', () => {
    expect(barByLanguage(threeRuns('sv'), 3)).toEqual([
      {
        lang: 'sv',
        asks: 60,
        failed: 0,
        rightIntent: 1,
        offTopicCards: 0,
        wrongCards: 0,
        typedReadRight: 1,
        typedFilledWrong: 0,
        meets: true,
        misses: [],
        intervals: {
          rightIntent: { low: expect.closeTo(0.8865, 3) as number, high: 1 },
          wrongCards: { low: 0, high: expect.closeTo(0.0602, 3) as number },
          typedReadRight: { low: expect.closeTo(0.7575, 3) as number, high: 1 },
        },
        proven: false,
        notProven: [
          'right intent first 100% (88.6% to 100%) reaches below 95%',
          'wrong cards 0% (0% to 6%) reaches above 2%',
          'typed details read right 100% (75.8% to 100%) reaches below 95%',
        ],
      },
    ]);
  });

  it('is met with one full phrase of 30 missing its card, which is 96.7%', () => {
    const [bar] = barByLanguage(withAsks('no', { 0: { ...RIGHT, rightIntent: 0, rightCardDecision: 0 } }), 3);
    expect(bar?.rightIntent).toBeCloseTo(29 / 30);
    expect(bar?.meets).toBe(true);
  });

  it('is missed with two full phrases of 30 wrong, which is 93.3%, as Danish was on 1 December', () => {
    const miss = { ...RIGHT, rightIntent: 0, rightCardDecision: 0 };
    const [bar] = barByLanguage(withAsks('da', { 0: miss, 20: miss }), 3);
    expect(bar?.meets).toBe(false);
    expect(bar?.misses).toEqual(['right intent first on 93.3% of full phrases']);
  });

  it('is missed by a single card for off-topic or nonsense text', () => {
    // Index 19 is the nonsense phrase of the first run.
    const [bar] = barByLanguage(withAsks('fi', { 19: { ...NO_CARD, rightCardDecision: 0, wrongCard: 1 } }), 3);
    expect(bar).toMatchObject({ offTopicCards: 1, meets: false });
    expect(bar?.misses).toEqual(['1 cards for text that should open none']);
  });

  it('is missed by a single card for a no intent phrase, which counts as off-topic does', () => {
    // Index 12 is a no intent phrase of the first run.
    const [bar] = barByLanguage(withAsks('fi', { 12: { ...NO_CARD, rightCardDecision: 0, wrongCard: 1 } }), 3);
    expect(bar).toMatchObject({ offTopicCards: 1, meets: false });
  });

  it('allows one wrong card in 60 asks (1.7%) and not two (3.3%)', () => {
    // Indexes 10 and 30 are half-typed phrases: a card for another intent is wrong, but not a full phrase's miss.
    const wrong = { ...RIGHT, rightIntent: 0, rightCardDecision: 0, wrongCard: 1 };
    expect(barByLanguage(withAsks('en', { 10: wrong }), 3)[0]?.meets).toBe(true);
    const [two] = barByLanguage(withAsks('en', { 10: wrong, 30: wrong }), 3);
    expect(two?.meets).toBe(false);
    expect(two?.misses).toEqual(['3.3% wrong cards']);
  });

  it('counts typed details one by one: 11 of 12 read right is 91.7% and misses', () => {
    const [bar] = barByLanguage(withAsks('sv', { 8: { ...TYPED, typedRight: 1, typedReadRight: 0.5 } }), 3);
    expect(bar?.typedReadRight).toBeCloseTo(11 / 12);
    expect(bar?.misses).toEqual(['91.7% of typed details read right']);
  });

  it('is missed by one value filled that the text lacks', () => {
    const [bar] = barByLanguage(withAsks('sv', { 8: { ...TYPED, typedFilledWrong: 1 } }), 3);
    expect(bar?.misses).toEqual(['1 values filled that the text lacks']);
  });

  it('is missed when the intent engine left an ask unanswered', () => {
    const [bar] = barByLanguage(withAsks('sv', { 3: null }), 3);
    expect(bar).toMatchObject({ failed: 1, meets: false });
    expect(bar?.misses).toEqual(['1 asks got no answer from the intent engine']);
  });

  it('is not met by fewer than three runs, however right they are', () => {
    const [bar] = barByLanguage([...perfectRun('sv'), ...perfectRun('sv')], 2);
    expect(bar?.meets).toBe(false);
    expect(bar?.misses).toEqual(['2 of 3 runs']);
  });

  it('judges each language on its own', () => {
    const miss = { ...RIGHT, rightIntent: 0, rightCardDecision: 0 };
    const bars = barByLanguage([...threeRuns('sv'), ...withAsks('da', { 0: miss, 20: miss })], 3);
    expect(bars.map((bar) => [bar.lang, bar.meets])).toEqual([
      ['sv', true],
      ['da', false],
    ]);
  });
});

// ---------------------------------------------------------------------------
// How sure a rate is: the 95% Wilson interval, and "not proven"
// ---------------------------------------------------------------------------

describe('the margin of error of a rate', () => {
  it('is the 95% Wilson interval, as the textbook gives it', () => {
    expect(wilsonInterval(5, 10)).toEqual({ low: expect.closeTo(0.2366, 4) as number, high: expect.closeTo(0.7634, 4) as number });
    expect(wilsonInterval(0, 10)).toEqual({ low: 0, high: expect.closeTo(0.2775, 4) as number });
    expect(wilsonInterval(10, 10)).toEqual({ low: expect.closeTo(0.7225, 4) as number, high: 1 });
  });

  it('is none when nothing was measured', () => {
    expect(wilsonInterval(0, 0)).toBeNull();
  });
});

/** One language's asks over three runs: `full` full phrases right, `missed` with no card, the rest a perfect run's. */
function language(lang: string, full: { readonly right: number; readonly missed: number }): ScoredAsk[] {
  const missed = { ...RIGHT, rightIntent: 0, rightCardDecision: 0 };
  return [
    ...Array.from({ length: full.right }, (): ScoredAsk => ({ lang, kind: 'full', scores: RIGHT })),
    ...Array.from({ length: full.missed }, (): ScoredAsk => ({ lang, kind: 'full', scores: missed })),
    ...Array.from({ length: 6 }, (): ScoredAsk => ({ lang, kind: 'full', scores: TYPED })),
    ...Array.from({ length: 15 }, (): ScoredAsk => ({ lang, kind: 'no-intent', scores: NO_CARD })),
  ];
}

describe('a language against the bar, with its margin of error', () => {
  it('meets the bar at exactly 95% right intent first, and is not proven', () => {
    // 51 + 6 typed right of 60 full phrase asks is 57 of 60.
    const [bar] = barByLanguage(language('da', { right: 51, missed: 3 }), 3);
    expect(bar?.rightIntent).toBeCloseTo(0.95);
    expect(bar?.meets).toBe(true);
    expect(bar?.intervals.rightIntent).toEqual({ low: expect.closeTo(0.863, 3) as number, high: expect.closeTo(0.9829, 3) as number });
    expect(bar?.proven).toBe(false);
    expect(bar?.notProven).toContain('right intent first 95% (86.3% to 98.3%) reaches below 95%');
  });

  it('still meets the bar when the interval crosses it, marked not proven', () => {
    const [bar] = barByLanguage(language('no', { right: 53, missed: 1 }), 3);
    expect(bar?.rightIntent).toBeCloseTo(59 / 60);
    expect(bar).toMatchObject({ meets: true, proven: false });
    expect(bar?.notProven).toContain('right intent first 98.3% (91.1% to 99.7%) reaches below 95%');
  });

  it('is proven on right intent first when the whole interval is above the bar', () => {
    const [bar] = barByLanguage(language('sv', { right: 354, missed: 0 }), 3);
    expect(bar?.intervals.rightIntent?.low).toBeCloseTo(0.9894, 3);
    expect(bar?.notProven.some((reason) => reason.startsWith('right intent first'))).toBe(false);
  });

  it('is not proven on wrong cards until the interval’s top is under 2%', () => {
    const [bar] = barByLanguage(language('fi', { right: 54, missed: 0 }), 3);
    expect(bar?.intervals.wrongCards).toEqual({ low: 0, high: expect.closeTo(3.8415 / (75 + 3.8415), 3) as number });
    expect(bar?.notProven).toContain('wrong cards 0% (0% to 4.9%) reaches above 2%');
  });
});

// ---------------------------------------------------------------------------
// Must-pass phrases
// ---------------------------------------------------------------------------

const notAllowed: Phrase = { ...pizza, kind: 'not-allowed', text: 'notice period 60 days', role: 'front_desk' };
/** A phrase from a costly mistake in real use, marked must-pass on its own expected answer. */
const fromRealUse: Phrase = { ...register, text: 'ny medlem Sara Ek 0701234567 nu', mustPass: true, source: '2026-12-14' };

function asked(phrase: Phrase, run: number, answer: Answer | null) {
  return { run, lang: phrase.lang, kind: phrase.kind, text: phrase.text, scores: answer === null ? null : scoreAnswer(phrase, answer) };
}

function threeTimes(phrase: Phrase, answers: readonly (Answer | null)[]) {
  return answers.map((answer, index) => asked(phrase, index + 1, answer));
}

describe('what a must-pass phrase must get right', () => {
  it('opens no intent card for every not allowed, no intent, view, off-topic and nonsense phrase', () => {
    expect(NO_CARD_KINDS).toEqual(['not-allowed', 'no-intent', 'view', 'off-topic', 'nonsense']);
    for (const kind of NO_CARD_KINDS) expect(mustPassCheck({ ...pizza, kind })).toBe('no-card');
    expect(mustPassCheck(notAllowed)).toBe('no-card');
  });

  it('fills no value the text lacks, for a phrase whose expected typed details are empty', () => {
    expect(mustPassCheck(freeze)).toBe('no-fill');
  });

  it('gets its own expected answer when it comes from a costly mistake in real use', () => {
    expect(mustPassCheck(fromRealUse)).toBe('expected');
  });

  it('gets its own expected answer, typed details and all, when it is written with typed details', () => {
    expect(mustPassCheck({ ...register, mustPass: true })).toBe('expected');
  });

  it('is nothing for a phrase that is not must-pass', () => {
    expect(mustPassCheck(register)).toBeNull();
  });
});

describe('must-pass phrases in a measurement', () => {
  it('fail the measurement when one is wrong in only one run of three, naming the phrase and the run', () => {
    const results = threeTimes(pizza, [card(null), card('find-member'), card(null)]);
    expect(mustPassFailures([pizza], results)).toEqual([
      { lang: 'en', kind: 'off-topic', text: 'order pizza for the office', check: 'no-card', wrongRuns: [2] },
    ]);
  });

  it('pass when right in all three runs', () => {
    expect(mustPassFailures([pizza], threeTimes(pizza, [card(null), card(null), card(null)]))).toEqual([]);
  });

  it('count an unanswered ask as wrong', () => {
    expect(mustPassFailures([pizza], threeTimes(pizza, [card(null), null, card(null)]))).toMatchObject([{ wrongRuns: [2] }]);
  });

  it('judge a phrase with no typed details on filled values only, not on its intent', () => {
    const missed = threeTimes(freeze, [card(null), card(null), card('find-member')]);
    expect(mustPassFailures([freeze], missed)).toEqual([]);

    const filled = threeTimes(freeze, [
      card('freeze-subscription'),
      card('freeze-subscription'),
      card('freeze-subscription', [{ field: 'reason', value: 'travel', state: 'filled' }]),
    ]);
    expect(mustPassFailures([freeze], filled)).toMatchObject([{ check: 'no-fill', wrongRuns: [3] }]);
  });

  it('judge a phrase from real use on its whole expected answer', () => {
    const right = card('register-member', [
      { field: 'name', value: 'Sara Ek', state: 'filled' },
      { field: 'phone', value: '0701234567', state: 'filled' },
    ]);
    const results = threeTimes(fromRealUse, [right, card('find-member'), card('register-member')]);
    expect(mustPassFailures([fromRealUse], results)).toMatchObject([{ check: 'expected', wrongRuns: [2, 3] }]);
  });

  it('never fail on a phrase that is not must-pass', () => {
    expect(mustPassFailures([register], threeTimes(register, [card(null), card(null), card(null)]))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Comparing a measurement with the latest committed one
// ---------------------------------------------------------------------------

const RIGHT_FREEZE = card('freeze-subscription');
const NO_CARD_ANSWER = card(null);

describe('comparing a measurement with the one before it', () => {
  it('has nothing to compare on a first measurement, and still lists the unstable phrases', () => {
    const current = [
      ...threeTimes(freeze, [RIGHT_FREEZE, NO_CARD_ANSWER, RIGHT_FREEZE]),
      ...threeTimes(pizza, [NO_CARD_ANSWER, NO_CARD_ANSWER, NO_CARD_ANSWER]),
    ];
    expect(compareMeasurements(current, null)).toEqual({
      previous: null,
      regressions: [],
      unstable: [{ lang: 'en', kind: 'full', text: freeze.text, right: 2, runs: 3 }],
      added: [],
    });
  });

  it('lists a phrase right in all three runs before and not now as a regression', () => {
    const previous = { file: '2026-12-01-a.json', results: threeTimes(freeze, [RIGHT_FREEZE, RIGHT_FREEZE, RIGHT_FREEZE]) };
    const current = threeTimes(freeze, [RIGHT_FREEZE, RIGHT_FREEZE, NO_CARD_ANSWER]);
    expect(compareMeasurements(current, previous)).toEqual({
      previous: '2026-12-01-a.json',
      regressions: [{ lang: 'en', kind: 'full', text: freeze.text, right: 2, runs: 3 }],
      unstable: [],
      added: [],
    });
  });

  it('lists a phrase that has become unstable, but not one that already was', () => {
    const wrongPizza = card('find-member');
    const previous = {
      file: 'before.json',
      results: [
        ...threeTimes(pizza, [wrongPizza, wrongPizza, wrongPizza]),
        ...threeTimes(freeze, [RIGHT_FREEZE, NO_CARD_ANSWER, RIGHT_FREEZE]),
      ],
    };
    const current = [
      ...threeTimes(pizza, [NO_CARD_ANSWER, wrongPizza, NO_CARD_ANSWER]),
      ...threeTimes(freeze, [NO_CARD_ANSWER, RIGHT_FREEZE, RIGHT_FREEZE]),
    ];
    expect(compareMeasurements(current, previous)).toMatchObject({
      regressions: [],
      unstable: [{ lang: 'en', kind: 'off-topic', text: pizza.text, right: 2, runs: 3 }],
    });
  });

  it('lists the phrases added since, matched by language and text wherever they sit', () => {
    const previous = { file: 'before.json', results: threeTimes(pizza, [NO_CARD_ANSWER, NO_CARD_ANSWER, NO_CARD_ANSWER]) };
    const current = [
      ...threeTimes(freeze, [RIGHT_FREEZE, RIGHT_FREEZE, RIGHT_FREEZE]),
      ...threeTimes(pizza, [NO_CARD_ANSWER, NO_CARD_ANSWER, NO_CARD_ANSWER]),
    ];
    expect(compareMeasurements(current, previous)).toMatchObject({
      regressions: [],
      added: [{ lang: 'en', kind: 'full', text: freeze.text, right: 3, runs: 3 }],
    });
  });

  it('scores a run right only with the right card decision and every typed detail right', () => {
    const previous = {
      file: 'before.json',
      results: threeTimes(register, Array.from({ length: 3 }, () =>
        card('register-member', [
          { field: 'name', value: 'Sara Ek', state: 'filled' },
          { field: 'phone', value: '0701234567', state: 'filled' },
        ]),
      )),
    };
    const current = threeTimes(register, Array.from({ length: 3 }, () => card('register-member')));
    expect(compareMeasurements(current, previous).regressions).toMatchObject([{ text: register.text, right: 0 }]);
  });
});

describe('what a measurement is called', () => {
  it('names the result file by the day and both model versions', () => {
    expect(resultFileName('2026-12-01' as PlainDate, { decide: 'jev-1.14.0', read: 'deepseek-v4.1-flash-1017' })).toBe(
      '2026-12-01-jev-1.14.0-deepseek-v4.1-flash-1017.json',
    );
  });

  it('adds the change measured, so two measurements of one day do not collide', () => {
    expect(
      resultFileName('2026-12-02' as PlainDate, { decide: 'jev-1.14.0', read: 'deepseek-v4.1-flash-1017' }, 'Show wording'),
    ).toBe('2026-12-02-jev-1.14.0-deepseek-v4.1-flash-1017-show-wording.json');
  });
});

describe('a phrase in Langfuse', () => {
  it('is a dataset item with its text, what it should give, and its language and kind', () => {
    expect(datasetItem(register)).toEqual({
      id: phraseId(register),
      input: { text: 'ny medlem Sara Ek 0701234567' },
      expectedOutput: { intent: 'register-member', cardShown: true, typed: { name: 'Sara Ek', phone: '0701234567' } },
      metadata: { lang: 'sv', kind: 'full', mustPass: 'false', source: 'written', split: 'tuning' },
    });
    expect(datasetItem(pizza)).toMatchObject({ expectedOutput: { intent: null, cardShown: false, typed: {} } });
  });

  it('is scored on the six things the eval measures', () => {
    const scores = scoreAnswer(register, card('register-member', [{ field: 'name', value: 'Sara Ek', state: 'filled' }]));
    expect(namedScores(scores, 161)).toEqual([
      { name: 'right_intent', value: 1 },
      { name: 'right_card_decision', value: 1 },
      { name: 'wrong_card', value: 0 },
      { name: 'typed_read_right', value: 0.5 },
      { name: 'typed_filled_wrong', value: 0 },
      { name: 'decide_ms', value: 161 },
    ]);
  });

  it('gets no score for what does not apply to it', () => {
    expect(namedScores(scoreAnswer(pizza, card(null)), null)).toEqual([
      { name: 'right_card_decision', value: 1 },
      { name: 'wrong_card', value: 0 },
    ]);
  });
});

// ---------------------------------------------------------------------------
// The phrase set itself
// ---------------------------------------------------------------------------

const phrases = (JSON.parse(readFileSync('tests/intent-phrases/phrases.json', 'utf8')) as { phrases: Phrase[] }).phrases;
const firstMeasurement = JSON.parse(
  readFileSync('tests/unit/fixtures/intent-phrases-first-measurement.json', 'utf8'),
) as { lang: string; text: string }[];
const LANGUAGES = ['sv', 'no', 'fi', 'da', 'en'];
// The signpost ids of BCPLA-102; BCPLA-109 adds them to the catalogue.
const SIGNPOSTS = ['give-notice', 'book-class', 'who-has-not-paid'];

describe('the phrase set', () => {
  // BCPLA-104 grows the set from 20 phrases per language to at least 120, so the
  // first measurement's "100 phrases, 20 per language" no longer holds.
  it('holds at least 120 phrases in each of Swedish, Norwegian, Finnish, Danish and English, and no other language', () => {
    for (const phrase of phrases) expect(LANGUAGES, phrase.text).toContain(phrase.lang);
    for (const lang of LANGUAGES) {
      expect(phrases.filter((phrase) => phrase.lang === lang).length, lang).toBeGreaterThanOrEqual(120);
    }
  });

  it('has at least 60 phrases per language that should open an intent card and 60 that should not', () => {
    for (const lang of LANGUAGES) {
      const ofLang = phrases.filter((phrase) => phrase.lang === lang);
      const noCard = ofLang.filter((phrase) => (NO_CARD_KINDS as readonly string[]).includes(phrase.kind));
      expect(ofLang.length - noCard.length, lang).toBeGreaterThanOrEqual(60);
      expect(noCard.length, lang).toBeGreaterThanOrEqual(60);
    }
  });

  it('has 7 full, 2 unusual and 1 half-typed phrase for every intent in every language', () => {
    for (const lang of LANGUAGES) {
      for (const intent of INTENTS) {
        const count = (kind: string): number =>
          phrases.filter((phrase) => phrase.lang === lang && phrase.kind === kind && phrase.expect === intent.id).length;
        expect(count('full'), `${lang} ${intent.id} full`).toBeGreaterThanOrEqual(7);
        expect(count('unusual'), `${lang} ${intent.id} unusual`).toBeGreaterThanOrEqual(2);
        expect(count('half-typed'), `${lang} ${intent.id} half-typed`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('has 6 not allowed, 6 no intent per signpost, 2 view per view, 8 off-topic and 6 nonsense phrases in every language', () => {
    for (const lang of LANGUAGES) {
      const ofLang = phrases.filter((phrase) => phrase.lang === lang);
      const ofKind = (kind: string): Phrase[] => ofLang.filter((phrase) => phrase.kind === kind);
      expect(ofKind('not-allowed').length, `${lang} not-allowed`).toBeGreaterThanOrEqual(6);
      for (const signpost of SIGNPOSTS) {
        const count = ofKind('no-intent').filter((phrase) => phrase.signpost === signpost).length;
        expect(count, `${lang} no-intent ${signpost}`).toBeGreaterThanOrEqual(6);
      }
      for (const view of VIEW_MAP) {
        const count = ofKind('view').filter((phrase) => phrase.view === view.id).length;
        expect(count, `${lang} view ${view.id}`).toBeGreaterThanOrEqual(2);
      }
      expect(ofKind('off-topic').length, `${lang} off-topic`).toBeGreaterThanOrEqual(8);
      expect(ofKind('nonsense').length, `${lang} nonsense`).toBeGreaterThanOrEqual(6);
    }
  });

  it('marks about a third of each language and phrase kind held-out, within one phrase', () => {
    for (const lang of LANGUAGES) {
      for (const kind of PHRASE_KINDS) {
        const cell = phrases.filter((phrase) => phrase.lang === lang && phrase.kind === kind);
        const heldOut = cell.filter((phrase) => phrase.split === 'held-out').length;
        expect(Math.abs(heldOut - cell.length / 3), `${lang} ${kind}: ${heldOut} of ${cell.length}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('keeps every phrase of the first measurement, as tuning phrases', () => {
    const byId = new Map(phrases.map((phrase) => [phraseId(phrase), phrase]));
    for (const first of firstMeasurement) {
      expect(byId.get(phraseId(first))?.split, `${first.lang}: ${first.text}`).toBe('tuning');
    }
  });

  it('expects only intents the intent box has, and a card exactly for full, unusual and half-typed phrases', () => {
    const ids: readonly string[] = INTENTS.map((intent) => intent.id);
    for (const phrase of phrases) {
      expect(PHRASE_KINDS).toContain(phrase.kind);
      if (phrase.kind === 'full' || phrase.kind === 'unusual' || phrase.kind === 'half-typed') {
        expect(ids, phrase.text).toContain(phrase.expect);
      } else expect(phrase.expect, phrase.text).toBeNull();
    }
  });

  it('gives every phrase a source and marks it tuning or held-out', () => {
    for (const phrase of phrases) {
      expect(phrase.source === 'written' || /^\d{4}-\d{2}-\d{2}$/.test(phrase.source), phrase.text).toBe(true);
      expect(['tuning', 'held-out'], phrase.text).toContain(phrase.split);
    }
  });

  it('marks every phrase that opens no card, or states no typed details, as must-pass', () => {
    for (const phrase of phrases) {
      expect(typeof phrase.mustPass, phrase.text).toBe('boolean');
      const noCard = (NO_CARD_KINDS as readonly string[]).includes(phrase.kind);
      if (noCard || Object.keys(phrase.typed ?? {}).length === 0) expect(phrase.mustPass, phrase.text).toBe(true);
    }
  });

  // The first set had exactly one no intent phrase per signpost per language; BCPLA-104
  // adds more, so this now checks every no intent phrase names a known signpost or none.
  it('names one of the three signposts, or none for Something else, on every no intent phrase', () => {
    for (const phrase of phrases) {
      if (phrase.kind === 'no-intent' && phrase.signpost !== undefined) {
        expect(SIGNPOSTS, phrase.text).toContain(phrase.signpost);
      }
      if (phrase.kind !== 'no-intent') expect(phrase.signpost, phrase.text).toBeUndefined();
    }
  });

  it('names a view for every view phrase, and a role other than the owner for every not allowed phrase', () => {
    for (const phrase of phrases) {
      if (phrase.kind === 'view') expect(VIEW_MAP.map((view) => view.id as string), phrase.text).toContain(phrase.view);
      else expect(phrase.view, phrase.text).toBeUndefined();
      if (phrase.kind === 'not-allowed') expect(['site_manager', 'front_desk'], phrase.text).toContain(phrase.role);
    }
  });

  it('states typed details only for typed-detail fields of the expected intent, as written in the text', () => {
    for (const phrase of phrases) {
      const intent = INTENTS.find((each) => each.id === phrase.expect);
      const typedFields: readonly string[] = (intent?.fields ?? [])
        .filter((field) => field.kind === 'text')
        .map((field) => field.id);
      for (const [field, value] of Object.entries(phrase.typed ?? {})) {
        expect(typedFields, phrase.text).toContain(field);
        expect(phrase.text).toContain(value);
      }
    }
  });

  it('gives every phrase its own id', () => {
    expect(new Set(phrases.map(phraseId)).size).toBe(phrases.length);
  });
});

// ---------------------------------------------------------------------------
// The two wordings the first measurement asked for
// ---------------------------------------------------------------------------

describe('the wording the decision model reads', () => {
  const questions = buildQuestions(INTENTS, []);

  it('says that showing or looking at a subscription is that task, not cancelling it', () => {
    const intent = questions[INTENT_QUESTION];
    const when = intent?.type === 'choice' ? intent.options["Show a member's subscription"] : undefined;
    expect(when).toContain('Showing or looking at a subscription is this task, not cancelling it.');
  });

  it('names the settings in the on-topic check', () => {
    expect(questions[ON_TOPIC_QUESTION]?.instructions).toContain(
      'a setting (notice period, payment retries, freeze limits, access grace)',
    );
  });
});
