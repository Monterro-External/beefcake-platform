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
 */

import { type Interval, type MustPassCheck, type Phrase, type PhraseKind, type Scores, INTENT_BAR } from './intent-evals';
import type { DecisionAnswers, IntentDescription } from './intents';

/** The intent the decision model ranks first for the asking role, and its probability, whatever the cut-off. */
export interface IntentPick {
  /** Null when the on-topic check says no: no cut-off would show a card. */
  readonly intentId: string | null;
  readonly probability: number;
}

/**
 * The first intent of the intent question among `intents` (the role's), with
 * its probability, as `rankIntents` would rank it with no cut-off. None when
 * the on-topic check says no. Ties go to the earlier intent.
 */
export function topIntent(_intents: readonly IntentDescription[], _answers: DecisionAnswers): IntentPick {
  throw new Error('not implemented');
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
export function calibratedAsk(_phrase: Phrase, _pick: IntentPick | null, _scores: Scores | null): CalibratedAsk {
  throw new Error('not implemented');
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
  _asks: readonly { readonly probability: number; readonly right: boolean }[],
  _count = 10,
): ReliabilityBin[] {
  throw new Error('not implemented');
}

/** Expected calibration error: each bin's gap between mean probability and accuracy, weighted by its asks. Null with no asks. */
export function expectedCalibrationError(_bins: readonly ReliabilityBin[]): number | null {
  throw new Error('not implemented');
}

// ---------------------------------------------------------------------------
// Risk against coverage
// ---------------------------------------------------------------------------

/** The cut-offs the table shows: 0.20 to 0.90 in steps of 0.05. */
export const CUT_OFFS: readonly number[] = [];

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
export function riskCoverage(_asks: readonly CalibratedAsk[], _cutOffs: readonly number[] = CUT_OFFS): RiskCoverageRow[] {
  throw new Error('not implemented');
}

/** The lowest cut-off whose wrong cards are at or under `maxWrongCards` with every must-pass phrase right. Null when none is. */
export function suggestCutOff(_rows: readonly RiskCoverageRow[], _maxWrongCards: number = INTENT_BAR.wrongCards): number | null {
  throw new Error('not implemented');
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
  _asks: readonly CalibratedAsk[],
  _options: { readonly maxWrongCards?: number; readonly cutOffs?: readonly number[] } = {},
): CutOffChoice {
  throw new Error('not implemented');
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
export function calibrationByLanguage(_asks: readonly CalibratedAsk[]): LanguageCalibration[] {
  throw new Error('not implemented');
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
  _asks: readonly { readonly lang: string; readonly split: Phrase['split']; readonly scores: Scores | null }[],
): HeldOutScore[] {
  throw new Error('not implemented');
}
