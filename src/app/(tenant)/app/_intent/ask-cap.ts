/**
 * The daily ask cap (ADR-0010, AC19): a tenant makes at most 5,000 asks in one
 * of its own calendar days. Above that the ask answers `{ available: false }`,
 * so the box hides until midnight where the tenant is, and one `errors` row
 * says so, for support to find without a log search.
 *
 * The rule is `countAsk()` in `src/domain/intent-limits.ts`. The count lives in
 * the server process, like the breaker, and so starts again when the process
 * does. That a tenant reached the cap today does not: it is read back from the
 * `errors` row on the tenant's first ask in a process, which also keeps a
 * second instance from writing a second row.
 */

import * as observability from '@/db/repositories/observability';
import type { TenantScope } from '@/db/repositories/scope';
import { type PlainDate, toIso } from '@/domain/dates';
import { type AskCount, DAILY_ASK_CAP, countAsk } from '@/domain/intent-limits';

/** The `where` of the errors row. */
export const DAILY_CAP_ERROR = 'intent.daily_cap';

/** Asks so far, by tenant id. */
export type AskCounts = Map<string, AskCount>;

const holder = globalThis as typeof globalThis & { __beefcakeIntentAskCounts?: AskCounts };

/** This server process's counts. On `globalThis` for the same reason as the breaker. */
export function processAskCounts(): AskCounts {
  holder.__beefcakeIntentAskCounts ??= new Map();
  return holder.__beefcakeIntentAskCounts;
}

/** The tenant reached the cap on this local day, by its `errors` row: the box stays hidden all of it. */
export function isCappedOn(scope: TenantScope, day: PlainDate): boolean {
  return reachedOn(scope, day);
}

function reachedOn(scope: TenantScope, day: PlainDate): boolean {
  const row = observability.latestError(scope, DAILY_CAP_ERROR);
  if (row === null) return false;
  try {
    return (JSON.parse(row.contextJson) as { day?: unknown }).day === day;
  } catch {
    return false;
  }
}

/**
 * Count one ask for the scope's tenant. False when it is above the cap: answer
 * unavailable and do not call the vendor. `today` is the tenant's local day and
 * `now` the instant of the ask.
 */
export function countsWithinCap(scope: TenantScope, today: PlainDate, now: Date, counts: AskCounts): boolean {
  const known = counts.get(scope.tenantId);
  const previous =
    known?.day === today ? known : reachedOn(scope, today) ? { day: today, asks: DAILY_ASK_CAP + 1 } : undefined;
  const counted = countAsk(previous, today);
  counts.set(scope.tenantId, counted.count);

  if (counted.reached && !reachedOn(scope, today)) {
    observability.recordError(scope, {
      where: DAILY_CAP_ERROR,
      message: `The intent box is hidden until midnight: the tenant made more than ${DAILY_ASK_CAP} asks today.`,
      severity: 'warn',
      context: { day: today, cap: DAILY_ASK_CAP },
      at: toIso(now),
    });
  }
  return counted.allowed;
}
