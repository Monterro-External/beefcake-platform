/**
 * What protects the intent engine and its bill (ADR-0010): the breaker that
 * stops asking a decision model that keeps failing, and the cap on how many
 * asks one tenant may make in a day.
 *
 * Pure rules. The instant and the tenant's local day are passed in; where the
 * state is kept (the server process, the `errors` table) is the caller's
 * business.
 */

import { type PlainDate, type Timezone, addDays, localDay, startOfDay } from './dates';

// ---------------------------------------------------------------------------
// The breaker
// ---------------------------------------------------------------------------

/** Failures or timeouts of the decision model in a row that open the breaker. */
export const BREAKER_FAILURES = 3;
/** How long the breaker stays open. The box asks again after the same time. */
export const BREAKER_OPEN_MS = 60_000;

export interface BreakerState {
  /** Decision-model failures in a row since the last answer. */
  readonly failures: number;
  /** When the breaker last opened, or null if it never has since the last answer. */
  readonly openedAt: Date | null;
}

export const CLOSED_BREAKER: BreakerState = { failures: 0, openedAt: null };

/** While open, the engine is unavailable and the vendor is not called. */
export function isBreakerOpen(state: BreakerState, now: Date): boolean {
  if (state.openedAt === null) return false;
  const openFor = now.getTime() - state.openedAt.getTime();
  // A clock that went backwards must not hold the breaker open for longer than its time.
  return openFor >= 0 && openFor < BREAKER_OPEN_MS;
}

/**
 * The breaker after one call to the decision model. An ask the client aborted
 * is neither outcome: do not report it. Once the open time has passed the count
 * starts again, so it takes three new failures in a row to open it again.
 */
export function afterDecision(state: BreakerState, outcome: 'answered' | 'failed', now: Date): BreakerState {
  if (outcome === 'answered') return CLOSED_BREAKER;
  const from = state.openedAt !== null && !isBreakerOpen(state, now) ? CLOSED_BREAKER : state;
  const failures = from.failures + 1;
  return { failures, openedAt: failures >= BREAKER_FAILURES && from.openedAt === null ? now : from.openedAt };
}

/**
 * How often an intent engine outage is written to the tenant's `errors`: once,
 * and again only after this long. The box asks again every minute while hidden,
 * so one row per ask would bury every other error.
 */
export const ENGINE_OUTAGE_REPEAT_MS = 10 * 60_000;

/** Whether this outage gets an `errors` row, given when the tenant's last one was written. */
export function recordsEngineOutage(lastRecordedAt: Date | null, now: Date): boolean {
  if (lastRecordedAt === null) return true;
  return now.getTime() - lastRecordedAt.getTime() >= ENGINE_OUTAGE_REPEAT_MS;
}

// ---------------------------------------------------------------------------
// The daily ask cap
// ---------------------------------------------------------------------------

/** Asks one tenant may make in one day, by the tenant's own calendar. */
export const DAILY_ASK_CAP = 5_000;

export interface AskCount {
  /** The tenant's local day the asks were made on. */
  readonly day: PlainDate;
  readonly asks: number;
}

export interface CountedAsk {
  readonly count: AskCount;
  /** False above the cap: the box is hidden until the tenant's next local day. */
  readonly allowed: boolean;
  /** True for the one ask that first went above the cap: the moment to write the `errors` row. */
  readonly reached: boolean;
}

/** Count one more ask on `today`. A count from another day is over: midnight where the tenant is starts a new one. */
export function countAsk(previous: AskCount | undefined, today: PlainDate, cap: number = DAILY_ASK_CAP): CountedAsk {
  const asks = previous !== undefined && previous.day === today ? previous.asks + 1 : 1;
  return { count: { day: today, asks }, allowed: asks <= cap, reached: asks === cap + 1 };
}

/**
 * How long until the next day starts where the tenant is: how long a capped
 * tenant's box stays hidden before it asks again.
 */
export function msUntilNextLocalDay(now: Date, timezone: Timezone): number {
  return startOfDay(addDays(localDay(now, timezone), 1), timezone).getTime() - now.getTime();
}
