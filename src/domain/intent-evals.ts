/**
 * What counts as right when the intent engine answers a phrase from the phrase
 * set, and the bar a measurement has to meet (BCPLA-64, BCPLA-74, BCPLA-83,
 * BCPLA-99). Pure: `npm run intent:measure` and any later eval score the same
 * way, so their numbers can be compared.
 *
 * The bar, per language over three runs of the phrase set: at least 95% right
 * intent first on full phrases, no intent card for any off-topic or nonsense
 * phrase, at most 2% wrong cards, at least 95% of typed details read right and
 * no value filled that the text lacks.
 */

import type { PlainDate } from './dates';
import type { FieldState, IntentCard } from './intents';

import type { Role } from '@/lib/session';

/** The phrase kinds of the glossary ("Measuring the intent engine"). */
export const PHRASE_KINDS = [
  'full',
  'unusual',
  'half-typed',
  'not-allowed',
  'no-intent',
  'view',
  'off-topic',
  'nonsense',
] as const;
export type PhraseKind = (typeof PHRASE_KINDS)[number];

/** The kinds whose right answer is no intent card. Every phrase of them is a must-pass phrase. */
export const NO_CARD_KINDS = ['not-allowed', 'no-intent', 'view', 'off-topic', 'nonsense'] as const satisfies readonly PhraseKind[];

/** One phrase of the phrase set, with what the intent box should do with it. */
export interface Phrase {
  readonly lang: string;
  readonly kind: PhraseKind;
  readonly text: string;
  /** The id of the intent whose card should show first, or null when no card should show. */
  readonly expect: string | null;
  /** For `no-intent`: the signpost the phrase asks for. Left out for Something else. */
  readonly signpost?: string;
  /** For `view`: the view a view link should offer. */
  readonly view?: string;
  /** The staff user's role that types it. The owner when left out; a `not-allowed` phrase names another. */
  readonly role?: Role;
  /** Typed details the text states, by field id, as written. */
  readonly typed?: Readonly<Record<string, string>>;
  /** A must-pass phrase has to come out right in every run, or the measurement fails. */
  readonly mustPass: boolean;
  /** `written`, or the day of the trace it was taken from in real use. */
  readonly source: 'written' | PlainDate;
  /** Held-out phrases are read only to accept a change, never tuned on. */
  readonly split: 'tuning' | 'held-out';
}

/** A typed-detail field of the first intent card: what staff see in it. */
export interface TypedAnswer {
  readonly field: string;
  readonly value: string | null;
  readonly state: FieldState;
}

/** What the intent box made of one phrase. */
export interface Answer {
  /** The intent of the first intent card, or null when no card shows. */
  readonly firstCard: string | null;
  /** The typed-detail fields of the first card. Empty when it has none. */
  readonly typed: readonly TypedAnswer[];
}

/** The answer in an ask's intent cards: the first card and its typed-detail fields. */
export function answerOf(cards: readonly IntentCard[]): Answer {
  const [first] = cards;
  if (first === undefined) return { firstCard: null, typed: [] };
  return {
    firstCard: first.intentId,
    typed: first.fields
      .filter((field) => field.kind === 'text')
      // A suggested value waits in the candidates until staff accept it.
      .map((field) => ({ field: field.id, value: field.value ?? field.candidates[0]?.value ?? null, state: field.state })),
  };
}

export interface Scores {
  /** 1 when the expected intent's card is first. Null for phrases that expect no card. */
  readonly rightIntent: number | null;
  /** 1 when the card decision is right: the expected card first, or no card when none is expected. A half-typed prefix may also show nothing. */
  readonly rightCardDecision: number;
  /** 1 when the first card is for another intent, or a card shows for a phrase that expects none. */
  readonly wrongCard: number;
  /** How many typed details the phrase states. */
  readonly typedExpected: number;
  /** How many of them the first card shows, suggested or filled, as written. */
  readonly typedRight: number;
  /** `typedRight` as a share, 0 to 1. Null when the phrase states none. */
  readonly typedReadRight: number | null;
  /** Typed details filled with a value the text does not contain. */
  readonly typedFilledWrong: number;
}

export function scoreAnswer(phrase: Phrase, answer: Answer): Scores {
  const cardShown = answer.firstCard !== null;
  const right = phrase.expect !== null && answer.firstCard === phrase.expect;
  const rightCardDecision =
    phrase.expect === null ? !cardShown : cardShown ? right : phrase.kind === 'half-typed';

  const haystack = phrase.text.toLowerCase();
  const typedFilledWrong = answer.typed.filter(
    (detail) => detail.state === 'filled' && detail.value !== null && !haystack.includes(detail.value.toLowerCase()),
  ).length;
  const expected = Object.entries(phrase.typed ?? {});
  const typedRight = expected.filter(([field, value]) =>
    answer.typed.some(
      (detail) =>
        detail.field === field &&
        (detail.state === 'suggested' || detail.state === 'filled') &&
        detail.value?.toLowerCase() === value.toLowerCase(),
    ),
  ).length;

  return {
    rightIntent: phrase.expect === null ? null : right ? 1 : 0,
    rightCardDecision: rightCardDecision ? 1 : 0,
    wrongCard: cardShown && !right ? 1 : 0,
    typedExpected: expected.length,
    typedRight,
    typedReadRight: expected.length === 0 ? null : typedRight / expected.length,
    typedFilledWrong,
  };
}

/** A stable id for a phrase, so its dataset item survives reordering the file. */
export function phraseId(phrase: Pick<Phrase, 'lang' | 'text'>): string {
  let hash = 2166136261;
  for (const char of `${phrase.lang}\u0000${phrase.text}`) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return `phrase-${phrase.lang}-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

// ---------------------------------------------------------------------------
// The bar
// ---------------------------------------------------------------------------

/** Constants, not settings: a change to the bar is a Spec decision. */
export const INTENT_BAR = {
  /** Runs of the whole phrase set a measurement needs. */
  runs: 3,
  /** Least share of full phrases with the right intent first. */
  rightIntent: 0.95,
  /** Largest share of asks that show a wrong card. */
  wrongCards: 0.02,
  /** Least share of typed details read right. */
  typedReadRight: 0.95,
} as const;

/** One ask of a measurement. `scores` is null when the intent engine gave no answer. */
export interface ScoredAsk {
  readonly lang: string;
  readonly kind: PhraseKind;
  readonly scores: Scores | null;
}

/** One language against the bar, over every run. Shares are null when nothing was measured for them. */
export interface LanguageBar {
  readonly lang: string;
  readonly asks: number;
  /** Asks the intent engine did not answer. Any of them and the bar is not met. */
  readonly failed: number;
  readonly rightIntent: number | null;
  /** Off-topic and nonsense asks that showed an intent card. */
  readonly offTopicCards: number;
  readonly wrongCards: number | null;
  readonly typedReadRight: number | null;
  readonly typedFilledWrong: number;
  readonly meets: boolean;
  /** Why not, in words. Empty when the bar is met. */
  readonly misses: readonly string[];
  /** The 95% Wilson interval of each rate. Null where the rate is. */
  readonly intervals: {
    readonly rightIntent: Interval | null;
    readonly wrongCards: Interval | null;
    readonly typedReadRight: Interval | null;
  };
  /** True when every interval lies on the right side of the bar. */
  readonly proven: boolean;
  /** Each rate whose interval reaches past the bar, in words. */
  readonly notProven: readonly string[];
}

function percent(share: number): string {
  return `${Math.round(share * 1000) / 10}%`;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/**
 * Each language against the bar, in the order the languages first appear.
 * `runs` is how many times the whole phrase set was run: fewer than three is
 * not a measurement, whatever the numbers say.
 */
export function barByLanguage(asks: readonly ScoredAsk[], runs: number): LanguageBar[] {
  const languages = [...new Set(asks.map((ask) => ask.lang))];
  return languages.map((lang) => {
    const mine = asks.filter((ask) => ask.lang === lang);
    const scored = mine.flatMap((ask) => (ask.scores === null ? [] : [{ kind: ask.kind, scores: ask.scores }]));
    const failed = mine.length - scored.length;
    const full = scored.filter((ask) => ask.kind === 'full' && ask.scores.rightIntent !== null);
    const rightIntent = full.length === 0 ? null : sum(full.map((ask) => ask.scores.rightIntent ?? 0)) / full.length;
    const offTopicCards = sum(
      scored.filter((ask) => ask.kind === 'off-topic' || ask.kind === 'nonsense').map((ask) => ask.scores.wrongCard),
    );
    const wrongCards = scored.length === 0 ? null : sum(scored.map((ask) => ask.scores.wrongCard)) / scored.length;
    const typedExpected = sum(scored.map((ask) => ask.scores.typedExpected));
    const typedReadRight = typedExpected === 0 ? null : sum(scored.map((ask) => ask.scores.typedRight)) / typedExpected;
    const typedFilledWrong = sum(scored.map((ask) => ask.scores.typedFilledWrong));

    const misses: string[] = [];
    if (runs < INTENT_BAR.runs) misses.push(`${runs} of ${INTENT_BAR.runs} runs`);
    if (failed > 0) misses.push(`${failed} asks got no answer from the intent engine`);
    if (rightIntent === null) misses.push('no full phrase was measured');
    else if (rightIntent < INTENT_BAR.rightIntent) misses.push(`right intent first on ${percent(rightIntent)} of full phrases`);
    if (offTopicCards > 0) misses.push(`${offTopicCards} cards for off-topic or nonsense text`);
    if (wrongCards !== null && wrongCards > INTENT_BAR.wrongCards) misses.push(`${percent(wrongCards)} wrong cards`);
    if (typedReadRight === null) misses.push('no typed detail was measured');
    else if (typedReadRight < INTENT_BAR.typedReadRight) misses.push(`${percent(typedReadRight)} of typed details read right`);
    if (typedFilledWrong > 0) misses.push(`${typedFilledWrong} values filled that the text lacks`);

    return {
      lang,
      asks: mine.length,
      failed,
      rightIntent,
      offTopicCards,
      wrongCards,
      typedReadRight,
      typedFilledWrong,
      meets: misses.length === 0,
      misses,
      intervals: { rightIntent: null, wrongCards: null, typedReadRight: null },
      proven: false,
      notProven: [],
    };
  });
}

// ---------------------------------------------------------------------------
// How sure a rate is
// ---------------------------------------------------------------------------

export interface Interval {
  readonly low: number;
  readonly high: number;
}

export function wilsonInterval(_successes: number, _trials: number): Interval | null {
  throw new Error('BCPLA-102: not yet');
}

// ---------------------------------------------------------------------------
// Must-pass phrases
// ---------------------------------------------------------------------------

export type MustPassCheck = 'no-card' | 'no-fill' | 'expected';

export function mustPassCheck(_phrase: Phrase): MustPassCheck | null {
  throw new Error('BCPLA-102: not yet');
}

/** One ask of a measurement, enough to judge and compare its phrase. */
export interface PhraseAsk {
  readonly run: number;
  readonly lang: string;
  readonly kind: PhraseKind;
  readonly text: string;
  readonly scores: Scores | null;
}

export interface MustPassFailure {
  readonly lang: string;
  readonly kind: PhraseKind;
  readonly text: string;
  readonly check: MustPassCheck;
  readonly wrongRuns: readonly number[];
}

export function mustPassFailures(_phrases: readonly Phrase[], _asks: readonly PhraseAsk[]): MustPassFailure[] {
  throw new Error('BCPLA-102: not yet');
}

// ---------------------------------------------------------------------------
// Comparing with the latest committed measurement
// ---------------------------------------------------------------------------

export interface PhraseRef {
  readonly lang: string;
  readonly kind: PhraseKind;
  readonly text: string;
  readonly right: number;
  readonly runs: number;
}

export interface Comparison {
  readonly previous: string | null;
  readonly regressions: readonly PhraseRef[];
  readonly unstable: readonly PhraseRef[];
  readonly added: readonly PhraseRef[];
}

export interface PreviousMeasurement {
  readonly file: string;
  readonly results: readonly PhraseAsk[];
}

export function compareMeasurements(_current: readonly PhraseAsk[], _previous: PreviousMeasurement | null): Comparison {
  throw new Error('BCPLA-102: not yet');
}

// ---------------------------------------------------------------------------
// What a measurement is called, in the repo and in Langfuse
// ---------------------------------------------------------------------------

export interface ModelVersions {
  readonly decide: string;
  readonly read: string;
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The committed result file: the day and both model versions, and the change
 * measured when there is one, so two measurements of a day do not collide.
 */
export function resultFileName(day: PlainDate, versions: ModelVersions, label = ''): string {
  const change = slug(label);
  return `${day}-${slug(versions.decide)}-${slug(versions.read)}${change === '' ? '' : `-${change}`}.json`;
}

/** The Langfuse dataset the phrases are upserted into. */
export const INTENT_DATASET = 'intent-phrases';

/** What a phrase should give, as the dataset item and every experiment item carry it. */
export interface ExpectedOutput {
  readonly intent: string | null;
  readonly cardShown: boolean;
  readonly typed: Readonly<Record<string, string>>;
}

export function expectedOutput(phrase: Phrase): ExpectedOutput {
  return { intent: phrase.expect, cardShown: phrase.expect !== null, typed: phrase.typed ?? {} };
}

/** A phrase as a dataset item. Upserted by id, so a rerun updates it instead of adding a second. */
export interface DatasetItem {
  readonly id: string;
  readonly input: { readonly text: string };
  readonly expectedOutput: ExpectedOutput;
  readonly metadata: Readonly<Record<string, string>>;
}

export function datasetItem(phrase: Phrase): DatasetItem {
  return {
    id: phraseId(phrase),
    input: { text: phrase.text },
    expectedOutput: expectedOutput(phrase),
    metadata: { lang: phrase.lang, kind: phrase.kind },
  };
}

export interface NamedScore {
  readonly name: string;
  readonly value: number;
}

/**
 * The scores one experiment item gets in Langfuse. A score that does not apply
 * to the phrase (right intent where no card is expected, typed details where
 * none are stated) is left out, not sent as zero.
 */
export function namedScores(scores: Scores, decideMs: number | null): NamedScore[] {
  const named: [string, number | null][] = [
    ['right_intent', scores.rightIntent],
    ['right_card_decision', scores.rightCardDecision],
    ['wrong_card', scores.wrongCard],
    ['typed_read_right', scores.typedReadRight],
    ['typed_filled_wrong', scores.typedExpected === 0 && scores.typedFilledWrong === 0 ? null : scores.typedFilledWrong],
    ['decide_ms', decideMs],
  ];
  return named.flatMap(([name, value]) => (value === null ? [] : [{ name, value }]));
}
