/**
 * The outcome of intent cards per tenant, intent and site-local day, from the
 * intent box's usage events (BCPLA-105).
 *
 * An outcome is what staff did with an intent card: *confirmed* untouched,
 * *corrected* (confirmed after changing a field by hand) or *dismissed*. A
 * Wrong? report counts as dismissed in `events`. `intent.confirmed` carries the
 * number of fields corrected by hand, not their names, so the report adds up
 * that number; the events' contract is unchanged (BCPLA-101).
 *
 * Pure: the report query groups the events by UTC hour and the staff user's
 * site timezone, and this module puts each hour on its site-local day. Every
 * Nordic offset is a whole number of hours, so an hour never straddles two
 * site-local days.
 */

import { type PlainDate, type Timezone, localDay } from '@/domain/dates';

/** The intent box's usage events of one tenant and intent, in one UTC hour, by staff on one timezone. */
export interface IntentOutcomeGroup {
  readonly tenantId: string;
  readonly intentId: string;
  readonly timezone: Timezone;
  /** The start of the UTC hour, an instant. */
  readonly hourStart: Date;
  readonly confirmed: number;
  readonly corrected: number;
  readonly dismissed: number;
  /** Fields corrected by hand, over the corrected intent cards. */
  readonly fieldsCorrected: number;
}

/** One tenant's intent cards of one intent on one site-local day. */
export interface IntentOutcomeRow {
  readonly tenantId: string;
  readonly day: PlainDate;
  readonly intentId: string;
  readonly cards: number;
  readonly confirmed: number;
  readonly corrected: number;
  readonly dismissed: number;
  /** Shares of `cards`, 0 to 1. */
  readonly confirmedShare: number;
  readonly correctedShare: number;
  readonly dismissedShare: number;
  /** Fields corrected by hand, over the corrected intent cards. */
  readonly fieldsCorrected: number;
}

interface Tally {
  tenantId: string;
  day: PlainDate;
  intentId: string;
  confirmed: number;
  corrected: number;
  dismissed: number;
  fieldsCorrected: number;
}

/**
 * Put each group on its site-local day, leave out days before `since`, and
 * add up per tenant, day and intent. Rows come ordered by tenant, day and intent.
 */
export function tallyIntentOutcomes(groups: readonly IntentOutcomeGroup[], since: PlainDate): IntentOutcomeRow[] {
  const tallies = new Map<string, Tally>();
  for (const group of groups) {
    const day = localDay(group.hourStart, group.timezone);
    if (day < since) continue;
    const key = `${group.tenantId}\u0000${day}\u0000${group.intentId}`;
    const tally = tallies.get(key) ?? {
      tenantId: group.tenantId,
      day,
      intentId: group.intentId,
      confirmed: 0,
      corrected: 0,
      dismissed: 0,
      fieldsCorrected: 0,
    };
    tally.confirmed += group.confirmed;
    tally.corrected += group.corrected;
    tally.dismissed += group.dismissed;
    tally.fieldsCorrected += group.fieldsCorrected;
    tallies.set(key, tally);
  }

  return [...tallies.values()]
    .sort((a, b) => compare(a.tenantId, b.tenantId) || compare(a.day, b.day) || compare(a.intentId, b.intentId))
    .map((tally) => {
      const cards = tally.confirmed + tally.corrected + tally.dismissed;
      const share = (n: number): number => (cards === 0 ? 0 : n / cards);
      return {
        tenantId: tally.tenantId,
        day: tally.day,
        intentId: tally.intentId,
        cards,
        confirmed: tally.confirmed,
        corrected: tally.corrected,
        dismissed: tally.dismissed,
        confirmedShare: share(tally.confirmed),
        correctedShare: share(tally.corrected),
        dismissedShare: share(tally.dismissed),
        fieldsCorrected: tally.fieldsCorrected,
      };
    });
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
