/**
 * How far the decision model's probabilities can be trusted, and where
 * `appear` should sit, without the phrase set being tuned to itself (BCPLA-111,
 * ADR-0011). Pure: the measurement runner gives it the asks and prints what
 * comes back.
 *
 * - The reliability diagram and ECE of the intent question: for the asks the
 *   on-topic check lets through, the probability of the first intent against
 *   how often that intent was the right one.
 * - Risk against coverage for `appear`: at each cut-off from 0.20 to 0.90, the
 *   share of asks that would show an intent card, the share of those that would
 *   be wrong, and the wrong cards as AC20 counts them (of every ask).
 * - The cut-off: the lowest that keeps wrong cards at or under the bar with
 *   every must-pass phrase right, chosen on tuning phrases and accepted on
 *   held-out phrases (`chooseCutOff`).
 * - Held-out phrases scored apart, one number per language.
 * - The cut-offs to set (BCPLA-119): `appear` over every phrase's intent pick,
 *   and the view link's own cut-off (`INTENT_THRESHOLDS.viewLink`) over the
 *   view and no intent phrases' view pick, each over every language and per
 *   language (`recommendCutOff`).
 */

import {
  type Interval,
  type MustPassCheck,
  type Phrase,
  type PhraseKind,
  type Scores,
  INTENT_BAR,
  expectedView,
  isRight,
  mustPassCheck,
  sum,
  wilsonInterval,
} from './intent-evals';
import {
  type DecisionAnswers,
  type IntentDescription,
  INTENT_QUESTION,
  INTENT_THRESHOLDS,
  ON_TOPIC_QUESTION,
  chosenSignpost,
  pickView,
} from './intents';
import { SIGNPOSTS, type ViewPermission } from './intent-catalogue';

/** The intent the decision model ranks first for the asking role, and its probability, whatever the cut-off. */
export interface IntentPick {
  /** Null when the on-topic check says no: no cut-off would show a card. */
  readonly intentId: string | null;
  readonly probability: number;
}

/**
 * The first intent of the intent question among `intents` (the role's), with
 * its probability, as `rankIntents` would rank it with no cut-off. None when
 * the on-topic check says no or a signpost (or Something else) ranks first. Ties go to the earlier intent.
 */
export function topIntent(intents: readonly IntentDescription[], answers: DecisionAnswers): IntentPick {
  const onTopic = answers[ON_TOPIC_QUESTION];
  if (onTopic?.type !== 'yes_no' || onTopic.probability < INTENT_THRESHOLDS.onTopic) return { intentId: null, probability: 0 };
  // A signpost or Something else ranked first opens no intent card at any cut-off (BCPLA-109).
  if (chosenSignpost(answers) !== null) return { intentId: null, probability: 0 };
  const choice = answers[INTENT_QUESTION];
  const probabilities = choice?.type === 'choice' ? choice.probabilities : {};
  let best: IntentPick = { intentId: null, probability: 0 };
  for (const intent of intents) {
    const probability = probabilities[intent.name] ?? 0;
    if (best.intentId === null || probability > best.probability) best = { intentId: intent.id, probability };
  }
  return best;
}

/** One ask of a measurement, as calibration reads it. */
export interface CalibratedAsk {
  readonly lang: string;
  readonly kind: PhraseKind;
  readonly text: string;
  readonly expect: string | null;
  readonly split: Phrase['split'];
  /** What the phrase must get right as a must-pass phrase. Null when it is not one. */
  readonly mustPass: MustPassCheck | null;
  /** Null when the intent engine gave no answer. */
  readonly pick: IntentPick | null;
  /** Every typed detail of the measured ask read right. */
  readonly typedRight: boolean;
  /** The measured ask filled a value the text lacks. */
  readonly filledWrong: boolean;
}

/** A phrase's ask as calibration reads it. `pick` and `scores` are null when the engine gave no answer. */
export function calibratedAsk(phrase: Phrase, pick: IntentPick | null, scores: Scores | null): CalibratedAsk {
  return {
    lang: phrase.lang,
    kind: phrase.kind,
    text: phrase.text,
    expect: phrase.expect,
    split: phrase.split,
    mustPass: mustPassCheck(phrase),
    pick: scores === null ? null : pick,
    typedRight: scores !== null && scores.typedRight === scores.typedExpected,
    filledWrong: scores !== null && scores.typedFilledWrong > 0,
  };
}

// ---------------------------------------------------------------------------
// The reliability diagram
// ---------------------------------------------------------------------------

/** One bin of the reliability diagram: asks whose probability is in [low, high), the last bin closed. */
export interface ReliabilityBin {
  readonly low: number;
  readonly high: number;
  readonly asks: number;
  /** Null for an empty bin. */
  readonly meanProbability: number | null;
  /** The share of the bin's asks whose first intent was right. Null for an empty bin. */
  readonly accuracy: number | null;
}

/** Ten bins of 0.1 for the probabilities given, empty ones included. */
export function reliabilityBins(
  asks: readonly { readonly probability: number; readonly right: boolean }[],
  count = 10,
): ReliabilityBin[] {
  const width = 1 / count;
  return Array.from({ length: count }, (_, index) => {
    const mine = asks.filter((ask) => Math.min(count - 1, Math.floor(ask.probability * count)) === index);
    return {
      low: round(index * width),
      high: round((index + 1) * width),
      asks: mine.length,
      meanProbability: mine.length === 0 ? null : sum(mine.map((ask) => ask.probability)) / mine.length,
      accuracy: mine.length === 0 ? null : mine.filter((ask) => ask.right).length / mine.length,
    };
  });
}

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/** Expected calibration error: each bin's gap between mean probability and accuracy, weighted by its asks. Null with no asks. */
export function expectedCalibrationError(bins: readonly ReliabilityBin[]): number | null {
  const total = sum(bins.map((bin) => bin.asks));
  if (total === 0) return null;
  return sum(
    bins.map((bin) =>
      bin.meanProbability === null || bin.accuracy === null ? 0 : (bin.asks / total) * Math.abs(bin.accuracy - bin.meanProbability),
    ),
  );
}

// ---------------------------------------------------------------------------
// Risk against coverage
// ---------------------------------------------------------------------------

/** The cut-offs the table shows: 0.20 to 0.90 in steps of 0.05. */
export const CUT_OFFS: readonly number[] = Array.from({ length: 15 }, (_, index) => round(0.2 + 0.05 * index));

export interface RiskCoverageRow {
  readonly cutOff: number;
  readonly asks: number;
  /** Asks that would show an intent card at this cut-off. */
  readonly cards: number;
  /** Of those, cards for another intent than expected, or for a phrase that expects none. */
  readonly wrong: number;
  /** `cards` of `asks`. Null with no asks. */
  readonly coverage: number | null;
  /** `wrong` of `cards`. Null when no card would show. */
  readonly risk: number | null;
  /** `wrong` of `asks`: AC20's wrong cards. Null with no asks. */
  readonly wrongCards: number | null;
  /** Must-pass phrases wrong in any run at this cut-off. */
  readonly mustPassWrong: number;
}

/** The asks at each cut-off: an intent card shows when the first intent's probability is at or over it. */
export function riskCoverage(asks: readonly CalibratedAsk[], cutOffs: readonly number[] = CUT_OFFS): RiskCoverageRow[] {
  return cutOffs.map((cutOff) => {
    let cards = 0;
    let wrong = 0;
    const mustPassWrong = new Set<string>();
    for (const ask of asks) {
      const card = cardAt(ask, cutOff);
      if (card !== null) {
        cards += 1;
        if (card !== ask.expect) wrong += 1;
      }
      if (ask.mustPass !== null && !passesAt(ask, ask.mustPass, card)) mustPassWrong.add(`${ask.lang}\u0000${ask.text}`);
    }
    return {
      cutOff,
      asks: asks.length,
      cards,
      wrong,
      coverage: asks.length === 0 ? null : cards / asks.length,
      risk: cards === 0 ? null : wrong / cards,
      wrongCards: asks.length === 0 ? null : wrong / asks.length,
      mustPassWrong: mustPassWrong.size,
    };
  });
}

/** The intent of the card the ask would show at `cutOff`, or null for none. */
function cardAt(ask: CalibratedAsk, cutOff: number): string | null {
  if (ask.pick === null || ask.pick.intentId === null) return null;
  return ask.pick.probability >= cutOff ? ask.pick.intentId : null;
}

/** A must-pass phrase's ask at a cut-off, by its own check. Unanswered is wrong. */
function passesAt(ask: CalibratedAsk, check: MustPassCheck, card: string | null): boolean {
  if (ask.pick === null) return false;
  switch (check) {
    case 'no-card':
      return card === null;
    case 'no-fill':
      return card === null || !ask.filledWrong;
    case 'expected': {
      const decision = card === null ? ask.expect === null || ask.kind === 'half-typed' : card === ask.expect;
      return decision && (card === null || (ask.typedRight && !ask.filledWrong));
    }
  }
}

/** The lowest cut-off whose wrong cards are at or under `maxWrongCards` with every must-pass phrase right. Null when none is. */
export function suggestCutOff(rows: readonly RiskCoverageRow[], maxWrongCards: number = INTENT_BAR.wrongCards): number | null {
  return [...rows].sort((a, b) => a.cutOff - b.cutOff).find((row) => meets(row, maxWrongCards))?.cutOff ?? null;
}

function meets(row: RiskCoverageRow, maxWrongCards: number): boolean {
  return row.wrongCards !== null && row.wrongCards <= maxWrongCards && row.mustPassWrong === 0;
}

/** A cut-off chosen on tuning phrases and checked on held-out phrases. */
export interface CutOffChoice {
  /** Null when no cut-off from the table meets the target on tuning phrases. */
  readonly cutOff: number | null;
  readonly maxWrongCards: number;
  /** The tuning phrases at the cut-off. */
  readonly tuning: RiskCoverageRow | null;
  /** The held-out phrases at the cut-off. Null without a cut-off or held-out asks. */
  readonly heldOut: RiskCoverageRow | null;
  /** The held-out phrases meet the target at the cut-off too. */
  readonly accepted: boolean;
}

/**
 * The cut-off for a target risk on tuning phrases, accepted on held-out ones:
 * the lowest cut-off whose tuning asks keep wrong cards at or under
 * `maxWrongCards` with every must-pass phrase right, then the held-out asks at
 * that cut-off. Held-out asks never move the cut-off.
 */
export function chooseCutOff(
  asks: readonly CalibratedAsk[],
  options: { readonly maxWrongCards?: number; readonly cutOffs?: readonly number[] } = {},
): CutOffChoice {
  const maxWrongCards = options.maxWrongCards ?? INTENT_BAR.wrongCards;
  const rows = riskCoverage(
    asks.filter((ask) => ask.split === 'tuning'),
    options.cutOffs ?? CUT_OFFS,
  );
  const cutOff = suggestCutOff(rows, maxWrongCards);
  if (cutOff === null) return { cutOff, maxWrongCards, tuning: null, heldOut: null, accepted: false };
  const heldOutAsks = asks.filter((ask) => ask.split === 'held-out');
  const [heldOut] = heldOutAsks.length === 0 ? [] : riskCoverage(heldOutAsks, [cutOff]);
  return {
    cutOff,
    maxWrongCards,
    tuning: rows.find((row) => row.cutOff === cutOff) ?? null,
    heldOut: heldOut ?? null,
    accepted: heldOut !== undefined && meets(heldOut, maxWrongCards),
  };
}

// ---------------------------------------------------------------------------
// Per language
// ---------------------------------------------------------------------------

export interface LanguageCalibration {
  readonly lang: string;
  /** Tuning asks the on-topic check let through, binned by the first intent's probability. */
  readonly reliability: readonly ReliabilityBin[];
  readonly ece: number | null;
  /** Tuning asks only. */
  readonly riskCoverage: readonly RiskCoverageRow[];
  readonly cutOff: CutOffChoice;
}

/** Calibration for each language, in the order the languages first appear. Reliability and the table read tuning asks only. */
export function calibrationByLanguage(asks: readonly CalibratedAsk[]): LanguageCalibration[] {
  return languagesOf(asks).map((lang) => {
    const mine = asks.filter((ask) => ask.lang === lang);
    const tuning = mine.filter((ask) => ask.split === 'tuning');
    const reliability = reliabilityBins(
      tuning.flatMap((ask) =>
        ask.pick === null || ask.pick.intentId === null
          ? []
          : [{ probability: ask.pick.probability, right: ask.pick.intentId === ask.expect }],
      ),
    );
    return {
      lang,
      reliability,
      ece: expectedCalibrationError(reliability),
      riskCoverage: riskCoverage(tuning),
      cutOff: chooseCutOff(mine),
    };
  });
}

function languagesOf(asks: readonly { readonly lang: string }[]): string[] {
  return [...new Set(asks.map((ask) => ask.lang))];
}

/** The held-out phrases of one language, as one number: the share of their asks that came out right. */
export interface HeldOutScore {
  readonly lang: string;
  readonly asks: number;
  readonly right: number;
  /** Null with no held-out asks. */
  readonly share: number | null;
  readonly interval: Interval | null;
}

/**
 * Each language's held-out asks scored apart, in the order the languages first
 * appear. Right as the comparison counts it: the right card decision, every
 * typed detail read right and nothing filled the text lacks. Unanswered is wrong.
 */
export function heldOutByLanguage(
  asks: readonly { readonly lang: string; readonly split: Phrase['split']; readonly scores: Scores | null }[],
): HeldOutScore[] {
  return languagesOf(asks).map((lang) => {
    const mine = asks.filter((ask) => ask.lang === lang && ask.split === 'held-out');
    const right = mine.filter((ask) => isRight(ask.scores)).length;
    return {
      lang,
      asks: mine.length,
      right,
      share: mine.length === 0 ? null : right / mine.length,
      interval: wilsonInterval(right, mine.length),
    };
  });
}

// ---------------------------------------------------------------------------
// The view link's cut-off, and the cut-offs to set (BCPLA-119)
// ---------------------------------------------------------------------------

/** The view a view link would open for an ask, and its probability, whatever the view link's cut-off. */
export interface ViewLinkPick {
  /** Null when no cut-off would offer a link: off-topic, an intent card shown, No page first, or a view the role may not open. */
  readonly viewId: string | null;
  readonly probability: number;
}

/** The view link `rankViews` would offer with no cut-off, as calibration reads it. */
export function topViewLink(
  intents: readonly IntentDescription[],
  answers: DecisionAnswers,
  mayOpen: (permission: ViewPermission) => boolean,
): ViewLinkPick {
  const pick = pickView(intents, answers, mayOpen);
  return pick === null ? { viewId: null, probability: 0 } : { viewId: pick.view.id, probability: pick.probability };
}

/** The phrase kinds the view link's cut-off is chosen over (BCPLA-119). */
const VIEW_LINK_KINDS: readonly PhraseKind[] = ['view', 'no-intent'];

/**
 * The view a phrase's view link should open: a view phrase's view (its list
 * view for one that needs an id), a no intent phrase's signpost's view. Null
 * when it should open none: Something else, and every other kind.
 */
export function expectedViewLink(phrase: Phrase): string | null {
  if (phrase.kind === 'view') return expectedView(phrase);
  if (phrase.kind !== 'no-intent' || phrase.signpost === undefined) return null;
  const signpost = SIGNPOSTS.find((entry) => entry.id === phrase.signpost);
  return signpost?.view ?? null;
}

/**
 * A view or no intent phrase's ask as the view link's cut-off reads it: `pick`
 * is the view (its id in `intentId`), `expect` the view it should open. No
 * must-pass check: none checks a view link. Null for the other kinds.
 */
export function viewCalibratedAsk(phrase: Phrase, pick: ViewLinkPick | null, scores: Scores | null): CalibratedAsk | null {
  if (!VIEW_LINK_KINDS.includes(phrase.kind)) return null;
  return {
    ...calibratedAsk(phrase, pick === null ? null : { intentId: pick.viewId, probability: pick.probability }, scores),
    expect: expectedViewLink(phrase),
    mustPass: null,
  };
}

/**
 * An ask that can say where a cut-off goes. An unanswered ask shows nothing at
 * any cut-off, so it would count as right everywhere and pull the cut-off down:
 * it is left out, unless a must-pass check holds it, which fails it instead.
 * With no answered asks there is no cut-off to recommend.
 */
function isEvidence(ask: CalibratedAsk): boolean {
  return ask.pick !== null || ask.mustPass !== null;
}

/** The constants a measurement recommends: `INTENT_THRESHOLDS.appear` and `INTENT_THRESHOLDS.viewLink`. */
export type CutOffConstant = 'appear' | 'viewLink';

/** One constant's cut-off, chosen on tuning phrases and accepted on held-out ones, over every language and per language. */
export interface CutOffRecommendation {
  readonly constant: CutOffConstant;
  /** The constant's value now. */
  readonly now: number;
  /** Risk against coverage over the tuning asks of every language. */
  readonly riskCoverage: readonly RiskCoverageRow[];
  /** One constant serves every language: this is the choice to set. */
  readonly overall: CutOffChoice;
  readonly byLanguage: readonly { readonly lang: string; readonly choice: CutOffChoice }[];
  /** The value to set the constant to: the overall cut-off when accepted on held-out phrases and not the value now. */
  readonly change: number | null;
}

/**
 * The recommended cut-off for one constant from its asks: every phrase's
 * intent asks for `appear`, the view and no intent asks (`viewCalibratedAsk`)
 * for `viewLink`. AC20's wrong ones of all asks, at or under the bar, with
 * every must-pass phrase right; chosen on tuning asks, accepted on held-out.
 * Unanswered asks with no must-pass check are left out (`isEvidence`).
 */
export function recommendCutOff(constant: CutOffConstant, all: readonly CalibratedAsk[]): CutOffRecommendation {
  const now = INTENT_THRESHOLDS[constant];
  const asks = all.filter(isEvidence);
  const overall = chooseCutOff(asks);
  return {
    constant,
    now,
    riskCoverage: riskCoverage(asks.filter((ask) => ask.split === 'tuning')),
    overall,
    // Every language measured is listed, one whose asks all went unanswered with no cut-off.
    byLanguage: languagesOf(all).map((lang) => ({ lang, choice: chooseCutOff(asks.filter((ask) => ask.lang === lang)) })),
    change: overall.accepted && overall.cutOff !== null && overall.cutOff !== now ? overall.cutOff : null,
  };
}
