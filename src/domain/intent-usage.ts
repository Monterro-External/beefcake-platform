/**
 * What the intent box measures while one task is typed, for the two usage
 * events that say after release whether the box helps new staff:
 *
 *  - `intent.confirmed`: the intent, the ms from the first keystroke to Confirm,
 *    the number of pauses in the typing and the number of fields corrected by hand;
 *  - `intent.dismissed`: the intent cards closed without Confirm; the intent of
 *    the top intent card and the ms they were shown. Wrong? on an intent card is
 *    one too, marked reported for the trace's outcome; the event is the same.
 *
 * Pure: every instant is passed in, as ms on any clock that only moves forward.
 * The box feeds it keystrokes, the top intent card on screen and Confirm; it
 * answers with the usage so far and, when there is one, the event to record.
 *
 * A task starts at the first keystroke in an empty box, or at the first
 * keystroke after a Confirm. A pause is a gap of `TYPING_PAUSE_MS` or more
 * between two keystrokes, or between the last keystroke and Confirm: each is a
 * moment the box asked, or would have asked, the intent engine.
 */

/** The pause in typing after which the intent box asks the intent engine. */
export const TYPING_PAUSE_MS = 200;

/** No measured time is longer than a week: a box left open over a weekend still counts. */
export const MAX_USAGE_MS = 7 * 24 * 60 * 60 * 1000;

/** No count (pauses, fields corrected) is higher than this. */
export const MAX_USAGE_COUNT = 10_000;

export interface IntentUsage {
  /** The first keystroke of the task being typed, or null between tasks. */
  readonly firstKeystrokeAt: number | null;
  readonly lastKeystrokeAt: number | null;
  /** Pauses between the keystrokes so far. */
  readonly pauses: number;
  /** Since when intent cards have been on screen without a break, or null when none are. */
  readonly shownSince: number | null;
  /** The intent of the top intent card on screen. */
  readonly topIntentId: string | null;
  /** An intent card was confirmed in this task: the intent cards closing is no dismissal. */
  readonly confirmed: boolean;
}

export const NO_USAGE: IntentUsage = {
  firstKeystrokeAt: null,
  lastKeystrokeAt: null,
  pauses: 0,
  shownSince: null,
  topIntentId: null,
  confirmed: false,
};

export interface ConfirmedUsage {
  readonly event: 'confirmed';
  readonly intentId: string;
  readonly msToConfirm: number;
  readonly pauses: number;
  readonly fieldsCorrected: number;
}

export interface DismissedUsage {
  readonly event: 'dismissed';
  /** The intent of the top intent card when the intent cards closed. */
  readonly intentId: string;
  readonly msShown: number;
  /** Staff pressed Wrong? on an intent card: a dismissal they also reported (BCPLA-116). */
  readonly reported?: true;
}

export type UsageEvent = ConfirmedUsage | DismissedUsage;

function wholeWithin(value: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(0, Math.round(value)));
}

function pauseSince(usage: IntentUsage, at: number): number {
  return usage.lastKeystrokeAt !== null && at - usage.lastKeystrokeAt >= TYPING_PAUSE_MS ? 1 : 0;
}

/** A keystroke in the intent box that left `text` in it. */
export function typed(usage: IntentUsage, text: string, at: number): IntentUsage {
  // Emptied: the task is dropped, and the next keystroke starts the next one.
  if (text.trim() === '') return { ...usage, firstKeystrokeAt: null, lastKeystrokeAt: null, pauses: 0 };
  if (usage.confirmed) {
    // Typing on after a Confirm is a new task. Intent cards still open count as shown from here.
    return {
      firstKeystrokeAt: at,
      lastKeystrokeAt: at,
      pauses: 0,
      shownSince: usage.shownSince === null ? null : at,
      topIntentId: usage.topIntentId,
      confirmed: false,
    };
  }
  if (usage.firstKeystrokeAt === null) return { ...usage, firstKeystrokeAt: at, lastKeystrokeAt: at, pauses: 0 };
  return { ...usage, lastKeystrokeAt: at, pauses: usage.pauses + pauseSince(usage, at) };
}

/**
 * The top intent card on screen is now this intent, or null when no intent
 * card is shown. Going from some to none without a Confirm is a dismissal.
 */
export function shown(
  usage: IntentUsage,
  topIntentId: string | null,
  at: number,
): { readonly usage: IntentUsage; readonly dismissed: DismissedUsage | null } {
  if (topIntentId !== null) {
    return { usage: { ...usage, shownSince: usage.shownSince ?? at, topIntentId }, dismissed: null };
  }
  if (usage.shownSince === null || usage.topIntentId === null) return { usage, dismissed: null };
  const dismissed: DismissedUsage | null = usage.confirmed
    ? null
    : { event: 'dismissed', intentId: usage.topIntentId, msShown: wholeWithin(at - usage.shownSince, MAX_USAGE_MS) };
  return { usage: { ...usage, shownSince: null, topIntentId: null, confirmed: false }, dismissed };
}

/**
 * Staff pressed Wrong? on the intent card of `intentId`: the intent cards
 * close, as a dismissal marked reported.
 */
export function reported(
  usage: IntentUsage,
  intentId: string,
  at: number,
): { readonly usage: IntentUsage; readonly dismissed: DismissedUsage } {
  // A report is said on purpose, so it counts after a Confirm in the same task too.
  const since = usage.shownSince ?? at;
  return {
    usage: { ...usage, shownSince: null, topIntentId: null, confirmed: false },
    dismissed: { event: 'dismissed', intentId, msShown: wholeWithin(at - since, MAX_USAGE_MS), reported: true },
  };
}

/** Staff left the page: whatever intent cards were open closed with it. */
export function left(
  usage: IntentUsage,
  at: number,
): { readonly usage: IntentUsage; readonly dismissed: DismissedUsage | null } {
  return shown(usage, null, at);
}

/**
 * How staff set a field's value: typed or chosen in the field's control
 * (`hand`), Accept on a suggestion (`accepted`), or a chip (`chip`). All three
 * pin the value; only `hand` is a correction of the intent engine.
 */
export type FieldSetBy = 'hand' | 'accepted' | 'chip';

export interface FieldEdit {
  readonly value: string;
  readonly by: FieldSetBy;
}

/** The fields of one intent card corrected by hand, for `intent.confirmed`. An emptied field was handed back. */
export function fieldsCorrectedByHand(edits: Readonly<Record<string, FieldEdit>>): number {
  return Object.values(edits).filter((edit) => edit.by === 'hand' && edit.value !== '').length;
}

/** Confirm on an intent card went through, with this many of its fields corrected by hand. */
export function confirmed(
  usage: IntentUsage,
  intentId: string,
  fieldsCorrected: number,
  at: number,
): { readonly usage: IntentUsage; readonly confirmed: ConfirmedUsage } {
  return {
    usage: { ...usage, confirmed: true },
    confirmed: {
      event: 'confirmed',
      intentId,
      msToConfirm: wholeWithin(at - (usage.firstKeystrokeAt ?? at), MAX_USAGE_MS),
      pauses: wholeWithin(usage.pauses + pauseSince(usage, at), MAX_USAGE_COUNT),
      fieldsCorrected: wholeWithin(fieldsCorrected, MAX_USAGE_COUNT),
    },
  };
}
