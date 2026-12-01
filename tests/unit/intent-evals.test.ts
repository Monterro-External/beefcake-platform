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
  PHRASE_KINDS,
  barByLanguage,
  datasetItem,
  namedScores,
  phraseId,
  resultFileName,
  scoreAnswer,
} from '@/domain/intent-evals';
import { INTENTS, INTENT_QUESTION, ON_TOPIC_QUESTION, buildQuestions } from '@/domain/intents';

const freeze: Phrase = {
  lang: 'en',
  kind: 'full',
  text: 'freeze anna lind 2 months injury',
  expect: 'freeze-subscription',
};
const register: Phrase = {
  lang: 'sv',
  kind: 'full',
  text: 'ny medlem Sara Ek 0701234567',
  expect: 'register-member',
  typed: { name: 'Sara Ek', phone: '0701234567' },
};
const pizza: Phrase = { lang: 'en', kind: 'offtopic', text: 'order pizza for the office', expect: null };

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
    const prefix: Phrase = { lang: 'sv', kind: 'prefix', text: 'fry', expect: 'freeze-subscription' };
    expect(scoreAnswer(prefix, card(null)).rightCardDecision).toBe(1);
  });

  it('counts any card for off-topic text as wrong, and none as right', () => {
    expect(scoreAnswer(pizza, card('find-member'))).toMatchObject({ rightIntent: null, rightCardDecision: 0, wrongCard: 1 });
    expect(scoreAnswer(pizza, card(null))).toMatchObject({ rightIntent: null, rightCardDecision: 1, wrongCard: 0 });
  });

  it('expects no card for a gym task that has no intent yet', () => {
    const notice: Phrase = {
      lang: 'en',
      kind: 'other-task',
      text: 'anna is giving notice, she is moving',
      expect: null,
      task: 'Give notice',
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
// The bar. One language's 20 phrases as in the phrase set: 10 full, 2 prefixes,
// 5 other tasks, 2 off-topic, 1 nonsense; two full phrases state two typed
// details each.
// ---------------------------------------------------------------------------

const RIGHT = { rightIntent: 1, rightCardDecision: 1, wrongCard: 0, typedExpected: 0, typedRight: 0, typedReadRight: null, typedFilledWrong: 0 } as const;
const NO_CARD = { ...RIGHT, rightIntent: null } as const;
const TYPED = { ...RIGHT, typedExpected: 2, typedRight: 2, typedReadRight: 1 } as const;

function perfectRun(lang: string): ScoredAsk[] {
  return [
    ...Array.from({ length: 8 }, (): ScoredAsk => ({ lang, kind: 'full', scores: RIGHT })),
    ...Array.from({ length: 2 }, (): ScoredAsk => ({ lang, kind: 'full', scores: TYPED })),
    ...Array.from({ length: 2 }, (): ScoredAsk => ({ lang, kind: 'prefix', scores: RIGHT })),
    ...Array.from({ length: 5 }, (): ScoredAsk => ({ lang, kind: 'other-task', scores: NO_CARD })),
    ...Array.from({ length: 2 }, (): ScoredAsk => ({ lang, kind: 'offtopic', scores: NO_CARD })),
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
    expect(bar?.misses).toEqual(['1 cards for off-topic or nonsense text']);
  });

  it('allows one wrong card in 60 asks (1.7%) and not two (3.3%)', () => {
    // Indexes 12 and 32 are other-task phrases: on-topic, but with no intent to show.
    const wrong = { ...NO_CARD, rightCardDecision: 0, wrongCard: 1 };
    expect(barByLanguage(withAsks('en', { 12: wrong }), 3)[0]?.meets).toBe(true);
    const [two] = barByLanguage(withAsks('en', { 12: wrong, 32: wrong }), 3);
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
      metadata: { lang: 'sv', kind: 'full' },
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

describe('the phrase set', () => {
  it('holds 100 phrases, 20 in each of Swedish, Norwegian, Finnish, Danish and English', () => {
    expect(phrases).toHaveLength(100);
    for (const lang of ['sv', 'no', 'fi', 'da', 'en']) {
      expect(phrases.filter((phrase) => phrase.lang === lang)).toHaveLength(20);
    }
  });

  it('expects only intents the intent box has, and a card exactly for full phrases and prefixes', () => {
    const ids: readonly string[] = INTENTS.map((intent) => intent.id);
    for (const phrase of phrases) {
      expect(PHRASE_KINDS).toContain(phrase.kind);
      if (phrase.kind === 'full' || phrase.kind === 'prefix') expect(ids, phrase.text).toContain(phrase.expect);
      else expect(phrase.expect, phrase.text).toBeNull();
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
    expect(new Set(phrases.map(phraseId)).size).toBe(100);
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
