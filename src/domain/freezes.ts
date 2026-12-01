/**
 * Freezes ("uppehåll" in Swedish, "frys" in Norwegian) pause a subscription for
 * a whole number of months. The member is not billed for frozen days, their
 * access card stops working, and their binding period is pushed out by the same
 * length so the gym does not lose committed months.
 *
 * The only subtle part is the end date. A freeze is stored as an inclusive
 * `starts_on` .. `ends_on` pair, and the member resumes on the day after
 * `ends_on`. A one-month freeze taken on the 15th resumes on the 15th of the
 * next month.
 *
 *   2026-01-15 + 1 month -> ends 2026-02-14, resumes 2026-02-15
 *   2026-03-31 + 1 month -> ends 2026-04-29, resumes 2026-04-30
 *
 * January and the summer months are the peak, so this runs thousands of times a
 * year.
 */

import {
  type PlainDate,
  addDays,
  addMonths,
  differenceInDays,
  isWithin,
  maxPlainDate,
  subDays,
} from './dates';
import { endsOnAfterBindingMoved } from './cancellation';

export interface FreezePeriod {
  readonly startsOn: PlainDate;
  /** Last frozen day, inclusive. */
  readonly endsOn: PlainDate;
  /** First day back, always `endsOn` + 1. */
  readonly resumesOn: PlainDate;
  readonly months: number;
  readonly days: number;
}

export const MIN_FREEZE_MONTHS = 1;

/**
 * Why a member freezes, as a freeze is saved: the member page's freeze form and
 * the intent card offer these, and nothing else. `criteria` tells the intent
 * engine's decision model when the reason fits.
 */
export const FREEZE_REASONS = [
  { value: 'travel', label: 'Travel', criteria: 'The member is travelling or away.' },
  { value: 'injury', label: 'Injury', criteria: 'The member is injured or ill.' },
  { value: 'parental_leave', label: 'Parental leave', criteria: 'The member is pregnant or on parental leave.' },
  { value: 'work', label: 'Work', criteria: 'The member’s job keeps them away.' },
  { value: 'other', label: 'Other', criteria: 'A reason is stated and it is none of the others.' },
] as const;

export type FreezeReason = (typeof FREEZE_REASONS)[number]['value'];

/**
 * Work out the inclusive end date and resume date of a freeze of `months`
 * whole months starting on `startsOn`.
 */
export function freezePeriod(startsOn: PlainDate, months: number): FreezePeriod {
  if (!Number.isInteger(months) || months < MIN_FREEZE_MONTHS) {
    throw new RangeError(`A freeze must be a whole number of months, got ${months}`);
  }

  // `addMonths` already clamps the day of month to the length of the target
  // month, so the month-end branch this used to have was doing the same work
  // twice.
  const resumesOn = addMonths(startsOn, months);

  const endsOn = subDays(resumesOn, 1);
  return {
    startsOn,
    endsOn,
    resumesOn,
    months,
    days: differenceInDays(endsOn, startsOn) + 1,
  };
}

export interface StoredFreeze {
  readonly startsOn: PlainDate;
  readonly endsOn: PlainDate;
}

export function isFrozenOn(freezes: readonly StoredFreeze[], day: PlainDate): boolean {
  return freezes.some((f) => isWithin(day, f.startsOn, f.endsOn));
}

export function activeFreezeOn(
  freezes: readonly StoredFreeze[],
  day: PlainDate,
): StoredFreeze | undefined {
  return freezes.find((f) => isWithin(day, f.startsOn, f.endsOn));
}

/** How many days of `period` a set of freezes covers. Overlaps count once. */
export function frozenDaysInPeriod(
  freezes: readonly StoredFreeze[],
  period: { from: PlainDate; to: PlainDate },
): number {
  const days = new Set<PlainDate>();
  for (const f of freezes) {
    const from = maxPlainDate(f.startsOn, period.from);
    const to = f.endsOn < period.to ? f.endsOn : period.to;
    for (let d = from; d <= to; d = addDays(d, 1)) days.add(d);
  }
  return days.size;
}

/** A freeze does not consume binding months: push `bindingUntil` out by its length. */
export function extendBinding(
  bindingUntil: PlainDate | null,
  freeze: FreezePeriod,
): PlainDate | null {
  if (bindingUntil === null) return null;
  return addDays(bindingUntil, freeze.days);
}

/**
 * Removing a freeze gives back the binding days it will no longer use.
 *
 * `removedOn` itself stays frozen: the card only works again after the night's
 * access sync. So a freeze removed before it starts gives back its whole length,
 * one removed part-way keeps the days up to and including `removedOn`, and one
 * removed on its last day gives back nothing.
 */
export function releaseBinding(
  bindingUntil: PlainDate | null,
  freeze: StoredFreeze,
  removedOn: PlainDate,
): PlainDate | null {
  if (bindingUntil === null) return null;
  const firstDayBack = maxPlainDate(freeze.startsOn, addDays(removedOn, 1));
  const unusedDays = Math.max(0, differenceInDays(freeze.endsOn, firstDayBack) + 1);
  return subDays(bindingUntil, unusedDays);
}

/**
 * What is left of a freeze removed on `removedOn`. The days already frozen
 * happened: the member was not billed for them and they stay on the binding
 * period, so a freeze that has started is cut short at `removedOn` and kept.
 * `null` when it had not started, and nothing of it remains.
 */
export function freezeAfterRemoval(freeze: StoredFreeze, removedOn: PlainDate): StoredFreeze | null {
  if (freeze.startsOn > removedOn) return null;
  return { startsOn: freeze.startsOn, endsOn: freeze.endsOn < removedOn ? freeze.endsOn : removedOn };
}

/**
 * The end of a binding period of `months` that starts on `startsOn`, pushed out
 * by every frozen day from `startsOn` on. A plan change starts a new binding
 * period this way, so a freeze running at the time, or booked ahead, extends it
 * exactly as it would have extended the old one.
 */
export function bindingFrom(
  startsOn: PlainDate,
  months: number,
  freezes: readonly StoredFreeze[],
): PlainDate {
  const committedUntil = addMonths(startsOn, months);
  const lastFrozenDay = freezes.reduce((latest, f) => maxPlainDate(latest, f.endsOn), startsOn);
  return addDays(committedUntil, frozenDaysInPeriod(freezes, { from: startsOn, to: lastFrozenDay }));
}

export interface FreezeRequest {
  readonly startsOn: PlainDate;
  readonly months: number;
}

export interface FreezeRules {
  /** Longest single freeze a tenant allows, in months. */
  readonly maxFreezeMonths: number;
  /** Total frozen months allowed per rolling 12 months. */
  readonly maxFreezeMonthsPerYear: number;
}

export type FreezeRejection =
  | { readonly ok: false; readonly reason: 'too_long'; readonly limitMonths: number }
  | { readonly ok: false; readonly reason: 'annual_limit'; readonly limitMonths: number }
  | { readonly ok: false; readonly reason: 'overlaps_existing' }
  | { readonly ok: false; readonly reason: 'starts_in_past' };

export type FreezeDecision = { readonly ok: true; readonly period: FreezePeriod } | FreezeRejection;

/**
 * What staff and the member read when a freeze is refused. One text per reason,
 * here and nowhere else, so every screen that refuses a freeze says the same
 * words.
 */
export const FREEZE_REFUSAL_TEXTS: Record<FreezeRejection['reason'], string> = {
  starts_in_past: 'A freeze cannot start in the past.',
  too_long: 'That is longer than this operator allows.',
  annual_limit: 'That would break the annual freeze limit.',
  overlaps_existing: 'The member already has a freeze covering those dates.',
};

export function freezeRefusalText(rejection: FreezeRejection): string {
  return FREEZE_REFUSAL_TEXTS[rejection.reason];
}

export function decideFreeze(
  request: FreezeRequest,
  existing: readonly StoredFreeze[],
  rules: FreezeRules,
  today: PlainDate,
): FreezeDecision {
  if (request.startsOn < today) return { ok: false, reason: 'starts_in_past' };
  if (request.months > rules.maxFreezeMonths) {
    return { ok: false, reason: 'too_long', limitMonths: rules.maxFreezeMonths };
  }

  const period = freezePeriod(request.startsOn, request.months);

  if (existing.some((f) => f.startsOn <= period.endsOn && period.startsOn <= f.endsOn)) {
    return { ok: false, reason: 'overlaps_existing' };
  }

  const yearFrom = addMonths(request.startsOn, -12);
  const monthsUsed = existing
    .filter((f) => f.endsOn >= yearFrom)
    .reduce((acc, f) => acc + (differenceInDays(f.endsOn, f.startsOn) + 1) / 30, 0);
  if (monthsUsed + request.months > rules.maxFreezeMonthsPerYear + 0.5) {
    return { ok: false, reason: 'annual_limit', limitMonths: rules.maxFreezeMonthsPerYear };
  }

  return { ok: true, period };
}

/** What a subscription has before a freeze is booked on it. */
export interface FreezeFacts {
  readonly existing: readonly StoredFreeze[];
  readonly bindingUntil: PlainDate | null;
  readonly rules: FreezeRules;
  readonly today: PlainDate;
}

export type FreezePreview =
  | {
      readonly ok: true;
      readonly period: FreezePeriod;
      /** Where the binding date moves, or null when the subscription has no binding period. */
      readonly binding: { readonly from: PlainDate; readonly to: PlainDate } | null;
    }
  | FreezeRejection;

/**
 * What freezing would do, without doing it: the period from the same decision
 * the freeze action makes, and where the binding date moves. An intent card
 * shows this before Confirm, so it has to agree with the action to the day.
 */
export function previewFreeze(request: FreezeRequest, facts: FreezeFacts): FreezePreview {
  const decision = decideFreeze(request, facts.existing, facts.rules, facts.today);
  if (!decision.ok) return decision;
  const to = extendBinding(facts.bindingUntil, decision.period);
  return {
    ok: true,
    period: decision.period,
    binding: facts.bindingUntil === null || to === null ? null : { from: facts.bindingUntil, to },
  };
}

/**
 * The consequence of a freeze, as the sentence an intent card shows before
 * Confirm. `formatDate` is the caller's, so the dates read in the tenant's locale.
 */
export function freezeConsequence(
  memberName: string,
  preview: Extract<FreezePreview, { ok: true }>,
  formatDate: (day: PlainDate) => string,
): string {
  const { period, binding } = preview;
  const frozen = `${memberName}'s subscription is frozen from ${formatDate(period.startsOn)} to ${formatDate(period.endsOn)}, and runs again from ${formatDate(period.resumesOn)}.`;
  if (binding === null) return frozen;
  return `${frozen} The binding period moves from ${formatDate(binding.from)} to ${formatDate(binding.to)}.`;
}

// ---------------------------------------------------------------------------
// Ending a freeze
// ---------------------------------------------------------------------------

export type FreezeRemovalRejection = { readonly ok: false; readonly reason: 'already_finished' | 'ends_today' };

/**
 * What staff read when a freeze cannot be ended. One text per reason, shared by
 * the member page's freeze removal and the End a freeze intent card.
 */
export const FREEZE_REMOVAL_REFUSAL_TEXTS: Record<FreezeRemovalRejection['reason'], string> = {
  already_finished: 'That freeze has already finished.',
  ends_today: 'That freeze ends today. The card works again tonight.',
};

export function freezeRemovalRefusalText(rejection: FreezeRemovalRejection): string {
  return FREEZE_REMOVAL_REFUSAL_TEXTS[rejection.reason];
}

/** Whether a freeze can still be ended on `today`: not once it has finished, nor on its last day. */
export function decideFreezeRemoval(
  freeze: StoredFreeze,
  today: PlainDate,
): { readonly ok: true } | FreezeRemovalRejection {
  if (freeze.endsOn < today) return { ok: false, reason: 'already_finished' };
  if (freeze.endsOn === today) return { ok: false, reason: 'ends_today' };
  return { ok: true };
}

/**
 * The freeze an End a freeze card ends: the current one, else the next
 * upcoming one. With neither, the one that finished last, so the card can say
 * it has finished. Null when the subscription was never frozen.
 */
export function freezeToEnd<F extends StoredFreeze>(freezes: readonly F[], today: PlainDate): F | null {
  const current = freezes.find((f) => isWithin(today, f.startsOn, f.endsOn));
  if (current !== undefined) return current;
  const byStart = [...freezes].sort((a, b) => (a.startsOn < b.startsOn ? -1 : a.startsOn > b.startsOn ? 1 : 0));
  return byStart.find((f) => f.startsOn > today) ?? byStart.filter((f) => f.endsOn < today).at(-1) ?? null;
}

/** What a subscription has when one of its freezes is ended. */
export interface FreezeRemovalFacts {
  readonly bindingUntil: PlainDate | null;
  /** Set once notice has been given. */
  readonly noticeEndsOn: PlainDate | null;
  /** The last day of membership, set once notice has been given. */
  readonly endsOn: PlainDate | null;
  readonly billToEndOfPeriod: boolean;
  readonly today: PlainDate;
}

export type FreezeRemovalPreview =
  | {
      readonly ok: true;
      readonly freeze: StoredFreeze;
      /** What stays of the freeze: cut at today when it has started, null when it is removed. */
      readonly kept: StoredFreeze | null;
      /** Where the binding date moves back to, or null when it does not move. */
      readonly binding: { readonly from: PlainDate; readonly to: PlainDate } | null;
      /** Where the last day of membership moves, when notice has been given. */
      readonly endsOn: { readonly from: PlainDate | null; readonly to: PlainDate } | null;
    }
  | FreezeRemovalRejection;

/**
 * What ending a freeze would do, without doing it, from the rule functions the
 * freeze removal action uses: `freezeAfterRemoval()`, `releaseBinding()` and
 * the last day of membership moved with the binding date.
 */
export function previewFreezeRemoval(freeze: StoredFreeze, facts: FreezeRemovalFacts): FreezeRemovalPreview {
  const decision = decideFreezeRemoval(freeze, facts.today);
  if (!decision.ok) return decision;
  const kept = freezeAfterRemoval(freeze, facts.today);
  const released = releaseBinding(facts.bindingUntil, freeze, facts.today);
  const binding =
    facts.bindingUntil !== null && released !== null && released !== facts.bindingUntil
      ? { from: facts.bindingUntil, to: released }
      : null;
  const endsOn =
    binding === null
      ? null
      : endsOnAfterBindingMoved(
          { noticeEndsOn: facts.noticeEndsOn, endsOn: facts.endsOn },
          binding.to,
          facts.today,
          facts.billToEndOfPeriod,
        );
  return { ok: true, freeze, kept, binding, endsOn: endsOn === null ? null : { from: facts.endsOn, to: endsOn } };
}

/**
 * The consequence of ending a freeze, as the sentence an intent card shows
 * before Confirm. `formatDate` is the caller's, so the dates read in the tenant's locale.
 */
export function freezeRemovalConsequence(
  memberName: string,
  preview: Extract<FreezeRemovalPreview, { ok: true }>,
  formatDate: (day: PlainDate) => string,
): string {
  const { freeze, kept, binding, endsOn } = preview;
  const period = `${memberName}'s freeze from ${formatDate(freeze.startsOn)} to ${formatDate(freeze.endsOn)}`;
  const sentences = [
    kept === null
      ? `${period} has not started and is removed.`
      : `${period} ends today, ${formatDate(kept.endsOn)}. The card works again tonight, once access syncs.`,
  ];
  if (binding !== null) {
    sentences.push(`The binding period moves back from ${formatDate(binding.from)} to ${formatDate(binding.to)}.`);
  }
  if (endsOn !== null) {
    sentences.push(
      endsOn.from === null
        ? `The last day of membership is ${formatDate(endsOn.to)}.`
        : `The last day of membership moves from ${formatDate(endsOn.from)} to ${formatDate(endsOn.to)}.`,
    );
  }
  return sentences.join(' ');
}
