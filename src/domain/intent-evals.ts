/**
 * What counts as right when the intent engine answers a phrase from the phrase
 * set, and the bar a measurement has to meet (BCPLA-64, BCPLA-74, BCPLA-83,
 * BCPLA-99, BCPLA-102). Pure: `npm run intent:measure` and any later eval
 * score the same way, so their numbers can be compared.
 *
 * The bar, per language over three runs of the phrase set: at least 95% right
 * intent first on full phrases, no intent card for any phrase that should open
 * none (not allowed, no intent, view, off-topic, nonsense), at most 2% wrong
 * cards, at least 95% of typed details read right and no value filled that the
 * text lacks. Each rate carries its 95% Wilson interval; a language whose
 * interval reaches past the bar is "not proven", which does not fail it.
 *
 * BCPLA-102 adds must-pass phrases, wrong in any run and the measurement fails,
 * and the comparison with the latest committed measurement, phrase by phrase.
 */

import type { PlainDate } from './dates';
import { SOMETHING_ELSE, VIEW_MAP, listViewOf } from './intent-catalogue';
import type { SpeedAndCost } from './intent-speed-cost';
import type { FieldState, IntentCard, IntentRole } from './intents';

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
  readonly role?: IntentRole;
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
  /** The signpost, or `something-else`, that ranked first; null when none did. Left out by older answers. */
  readonly signpost?: string | null;
  /** The view the view link opens; null when none is offered. Left out by older answers. */
  readonly view?: string | null;
}

/** The answer in an ask's intent cards: the first card and its typed-detail fields. */
export function answerOf(cards: readonly IntentCard[], signpost: string | null = null, view: string | null = null): Answer {
  const [first] = cards;
  if (first === undefined) return { firstCard: null, typed: [], signpost, view };
  return {
    firstCard: first.intentId,
    signpost,
    view,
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
  /**
   * For a no intent phrase only: 1 when its signpost (Something else when it
   * names none) ranked first. Not part of the bar and not of must-pass.
   */
  readonly rightSignpost?: number;
  /**
   * For a view phrase only: 1 when the view link opens its view (the list view
   * for a view that needs an id). Not part of the bar and not of must-pass.
   */
  readonly rightView?: number;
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
    ...(phrase.kind === 'no-intent' ? { rightSignpost: answer.signpost === expectedSignpost(phrase) ? 1 : 0 } : {}),
    ...(phrase.kind === 'view' ? { rightView: answer.view === expectedView(phrase) ? 1 : 0 } : {}),
  };
}

/** What a no intent phrase should rank first: its signpost, or Something else when it names none. */
export function expectedSignpost(phrase: Phrase): string {
  return phrase.signpost ?? SOMETHING_ELSE.id;
}

/** One language's no intent asks, and how many chose the expected signpost or Something else. */
export interface LanguageSignposts {
  readonly lang: string;
  readonly asks: number;
  readonly right: number;
}

/**
 * Per language, in the order the languages first appear: the no intent asks
 * and how many ranked their signpost (or Something else) first. An unanswered
 * ask counts, as not right.
 */
export function signpostsByLanguage(asks: readonly ScoredAsk[]): LanguageSignposts[] {
  return rightByLanguage(asks, 'no-intent', 'rightSignpost');
}

/** Per language, in the order the languages first appear: the asks of one kind and how many scored 1 on `score`. */
function rightByLanguage(
  asks: readonly ScoredAsk[],
  kind: PhraseKind,
  score: 'rightSignpost' | 'rightView',
): LanguageSignposts[] {
  const byLang = new Map<string, { asks: number; right: number }>();
  for (const ask of asks) {
    if (ask.kind !== kind) continue;
    const tally = byLang.get(ask.lang) ?? { asks: 0, right: 0 };
    tally.asks += 1;
    if (ask.scores?.[score] === 1) tally.right += 1;
    byLang.set(ask.lang, tally);
  }
  return [...byLang].map(([lang, tally]) => ({ lang, ...tally }));
}

/**
 * The view a view phrase's view link should open: its view, or for a view that
 * needs an id (one member, one class) the list view its page sits under, as
 * `rankViews()` links it.
 */
export function expectedView(phrase: Phrase): string {
  const view = VIEW_MAP.find((entry) => entry.id === phrase.view);
  if (view === undefined) return phrase.view ?? '';
  return (listViewOf(view) ?? view).id;
}

/**
 * Per language, in the order the languages first appear: the view asks and how
 * many offered a view link to the expected view. An unanswered ask counts, as
 * not right.
 */
export function viewLinksByLanguage(asks: readonly ScoredAsk[]): LanguageSignposts[] {
  return rightByLanguage(asks, 'view', 'rightView');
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
  /** Asks of a kind that should open no card (not allowed, no intent, view, off-topic, nonsense) that showed one. */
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

/** The total of some numbers; 0 for none. Shared with `intent-calibration.ts`. */
export function sum(values: readonly number[]): number {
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
    const fullRight = sum(full.map((ask) => ask.scores.rightIntent ?? 0));
    const rightIntent = full.length === 0 ? null : fullRight / full.length;
    const offTopicCards = sum(scored.filter((ask) => isNoCardKind(ask.kind)).map((ask) => ask.scores.wrongCard));
    const wrongCardCount = sum(scored.map((ask) => ask.scores.wrongCard));
    const wrongCards = scored.length === 0 ? null : wrongCardCount / scored.length;
    const typedExpected = sum(scored.map((ask) => ask.scores.typedExpected));
    const typedRightCount = sum(scored.map((ask) => ask.scores.typedRight));
    const typedReadRight = typedExpected === 0 ? null : typedRightCount / typedExpected;
    const typedFilledWrong = sum(scored.map((ask) => ask.scores.typedFilledWrong));

    const misses: string[] = [];
    if (runs < INTENT_BAR.runs) misses.push(`${runs} of ${INTENT_BAR.runs} runs`);
    if (failed > 0) misses.push(`${failed} asks got no answer from the intent engine`);
    if (rightIntent === null) misses.push('no full phrase was measured');
    else if (rightIntent < INTENT_BAR.rightIntent) misses.push(`right intent first on ${percent(rightIntent)} of full phrases`);
    if (offTopicCards > 0) misses.push(`${offTopicCards} cards for text that should open none`);
    if (wrongCards !== null && wrongCards > INTENT_BAR.wrongCards) misses.push(`${percent(wrongCards)} wrong cards`);
    if (typedReadRight === null) misses.push('no typed detail was measured');
    else if (typedReadRight < INTENT_BAR.typedReadRight) misses.push(`${percent(typedReadRight)} of typed details read right`);
    if (typedFilledWrong > 0) misses.push(`${typedFilledWrong} values filled that the text lacks`);

    const intervals = {
      rightIntent: wilsonInterval(fullRight, full.length),
      wrongCards: wilsonInterval(wrongCardCount, scored.length),
      typedReadRight: wilsonInterval(typedRightCount, typedExpected),
    };
    const notProven: string[] = [];
    const reaches = (name: string, rate: number | null, interval: Interval | null, bar: number, side: 'below' | 'above'): void => {
      if (rate === null || interval === null) return;
      const past = side === 'below' ? interval.low < bar : interval.high > bar;
      if (past) {
        notProven.push(`${name} ${percent(rate)} (${percent(interval.low)} to ${percent(interval.high)}) reaches ${side} ${percent(bar)}`);
      }
    };
    reaches('right intent first', rightIntent, intervals.rightIntent, INTENT_BAR.rightIntent, 'below');
    reaches('wrong cards', wrongCards, intervals.wrongCards, INTENT_BAR.wrongCards, 'above');
    reaches('typed details read right', typedReadRight, intervals.typedReadRight, INTENT_BAR.typedReadRight, 'below');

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
      intervals,
      proven: notProven.length === 0,
      notProven,
    };
  });
}

// ---------------------------------------------------------------------------
// How sure a rate is
// ---------------------------------------------------------------------------

/** A margin of error: the range a rate's true value lies in, 95% of the time. */
export interface Interval {
  readonly low: number;
  readonly high: number;
}

/** z for a two-sided 95% interval. */
const Z95 = 1.959963984540054;

/**
 * The 95% Wilson score interval of `successes` in `trials`. Unlike the plain
 * normal interval it stays inside 0 to 1 and is honest at 0% and 100%, which
 * is where a small phrase set's rates sit. Null when nothing was measured.
 */
export function wilsonInterval(successes: number, trials: number): Interval | null {
  if (trials <= 0) return null;
  const p = successes / trials;
  const z2 = Z95 * Z95;
  const denominator = 1 + z2 / trials;
  const centre = (p + z2 / (2 * trials)) / denominator;
  const half = (Z95 * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denominator;
  return {
    low: successes === 0 ? 0 : Math.max(0, centre - half),
    high: successes === trials ? 1 : Math.min(1, centre + half),
  };
}

// ---------------------------------------------------------------------------
// Must-pass phrases
// ---------------------------------------------------------------------------

/**
 * What a must-pass phrase must get right in every run:
 * - `no-card`: open no intent card (every not allowed, no intent, view, off-topic and nonsense phrase);
 * - `no-fill`: fill no value the text lacks (a phrase whose expected typed details are empty);
 * - `expected`: its own expected answer, card and every typed detail (a phrase from a costly mistake in real use).
 */
export type MustPassCheck = 'no-card' | 'no-fill' | 'expected';

function isNoCardKind(kind: PhraseKind): boolean {
  return (NO_CARD_KINDS as readonly PhraseKind[]).includes(kind);
}

/** Null when the phrase is not a must-pass phrase. */
export function mustPassCheck(phrase: Phrase): MustPassCheck | null {
  if (!phrase.mustPass) return null;
  if (isNoCardKind(phrase.kind)) return 'no-card';
  // A phrase from real use is marked must-pass for the mistake it caught: its whole answer.
  if (phrase.source !== 'written') return 'expected';
  if (Object.keys(phrase.typed ?? {}).length === 0) return 'no-fill';
  return 'expected';
}

function passesCheck(check: MustPassCheck, scores: Scores | null): boolean {
  if (scores === null) return false;
  switch (check) {
    case 'no-card':
      return scores.rightCardDecision === 1 && scores.typedFilledWrong === 0;
    case 'no-fill':
      return scores.typedFilledWrong === 0;
    case 'expected':
      return isRight(scores);
  }
}

/** One ask of a measurement, enough to judge and compare its phrase. */
export interface PhraseAsk {
  readonly run: number;
  readonly lang: string;
  readonly kind: PhraseKind;
  readonly text: string;
  /** Null when the intent engine gave no answer. */
  readonly scores: Scores | null;
}

/** A must-pass phrase that was wrong, and the runs it was wrong in. */
export interface MustPassFailure {
  readonly lang: string;
  readonly kind: PhraseKind;
  readonly text: string;
  readonly check: MustPassCheck;
  readonly wrongRuns: readonly number[];
}

/** Every must-pass phrase wrong in any run, in phrase-set order. An unanswered ask is wrong. */
export function mustPassFailures(phrases: readonly Phrase[], asks: readonly PhraseAsk[]): MustPassFailure[] {
  const byPhrase = groupByPhrase(asks);
  return phrases.flatMap((phrase) => {
    const check = mustPassCheck(phrase);
    if (check === null) return [];
    const wrongRuns = (byPhrase.get(phraseId(phrase)) ?? [])
      .filter((ask) => !passesCheck(check, ask.scores))
      .map((ask) => ask.run);
    return wrongRuns.length === 0 ? [] : [{ lang: phrase.lang, kind: phrase.kind, text: phrase.text, check, wrongRuns }];
  });
}

// ---------------------------------------------------------------------------
// Comparing with the latest committed measurement
// ---------------------------------------------------------------------------

/**
 * Right in a run: the right card decision, the expected signpost for a no
 * intent phrase, the expected view link for a view phrase, every typed
 * detail read right and nothing filled the text lacks.
 */
export function isRight(scores: Scores | null): boolean {
  return (
    scores !== null &&
    scores.rightCardDecision === 1 &&
    scores.rightSignpost !== 0 &&
    scores.rightView !== 0 &&
    scores.typedRight === scores.typedExpected &&
    scores.typedFilledWrong === 0
  );
}

function groupByPhrase(asks: readonly PhraseAsk[]): Map<string, PhraseAsk[]> {
  const groups = new Map<string, PhraseAsk[]>();
  for (const ask of asks) {
    const id = phraseId(ask);
    const group = groups.get(id);
    if (group === undefined) groups.set(id, [ask]);
    else group.push(ask);
  }
  return groups;
}

/** A phrase and how many of its runs came out right. */
export interface PhraseRef {
  readonly lang: string;
  readonly kind: PhraseKind;
  readonly text: string;
  readonly right: number;
  readonly runs: number;
}

function refOf(asks: readonly PhraseAsk[]): PhraseRef | null {
  const [first] = asks;
  if (first === undefined) return null;
  return {
    lang: first.lang,
    kind: first.kind,
    text: first.text,
    right: asks.filter((ask) => isRight(ask.scores)).length,
    runs: asks.length,
  };
}

const isUnstable = (ref: PhraseRef): boolean => ref.right > 0 && ref.right < ref.runs;
const isAllRight = (ref: PhraseRef): boolean => ref.right === ref.runs;

/** A measurement beside the one before it, phrase by phrase. */
export interface Comparison {
  /** The file compared with. Null for a first measurement. */
  readonly previous: string | null;
  /** Right in all runs before, not now. */
  readonly regressions: readonly PhraseRef[];
  /** Unstable phrases now that were not before (every unstable phrase on a first measurement). Regressions are not repeated. */
  readonly unstable: readonly PhraseRef[];
  /** Phrases not in the previous measurement. */
  readonly added: readonly PhraseRef[];
}

/** The latest committed measurement, as much of it as a comparison reads. */
export interface PreviousMeasurement {
  readonly file: string;
  readonly results: readonly PhraseAsk[];
  /** Its speed and cost (BCPLA-103), to show beside the new figures. Missing in measurements made before. */
  readonly speed?: readonly SpeedAndCost[];
}

/** Phrases are matched by language and text, so reordering the phrase set changes nothing. */
export function compareMeasurements(current: readonly PhraseAsk[], previous: PreviousMeasurement | null): Comparison {
  const before = previous === null ? new Map<string, PhraseAsk[]>() : groupByPhrase(previous.results);
  const regressions: PhraseRef[] = [];
  const unstable: PhraseRef[] = [];
  const added: PhraseRef[] = [];
  for (const [id, asks] of groupByPhrase(current)) {
    const now = refOf(asks);
    if (now === null) continue;
    const then = refOf(before.get(id) ?? []);
    if (previous !== null && then === null) added.push(now);
    if (then !== null && isAllRight(then) && !isAllRight(now)) regressions.push(now);
    else if (isUnstable(now) && (then === null || !isUnstable(then))) unstable.push(now);
  }
  return { previous: previous?.file ?? null, regressions, unstable, added };
}

// ---------------------------------------------------------------------------
// What a measurement is called, in the repo and in Langfuse
// ---------------------------------------------------------------------------

export interface ModelVersions {
  readonly decide: string;
  readonly read: string;
}

/** Text as a part of a result file's name. */
export function slug(text: string): string {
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
    metadata: {
      lang: phrase.lang,
      kind: phrase.kind,
      mustPass: String(phrase.mustPass),
      source: phrase.source,
      split: phrase.split,
      ...(phrase.signpost === undefined ? {} : { signpost: phrase.signpost }),
      ...(phrase.view === undefined ? {} : { view: phrase.view }),
      ...(phrase.role === undefined ? {} : { role: phrase.role }),
    },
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
