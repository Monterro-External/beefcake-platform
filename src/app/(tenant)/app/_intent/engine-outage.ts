/**
 * An intent engine outage, for support (ADR-0010): when the decision model
 * gives no answer (a timeout, a 5xx, an unreadable reply, the breaker open) the
 * box is hidden for the tenant's staff, and one `errors` row says so, read on
 * the tenant's Errors card like the daily cap's. Not one per ask: the rule in
 * `recordsEngineOutage()` writes again only after `ENGINE_OUTAGE_REPEAT_MS`.
 * The last row is read back from `errors`, so a second server process does not
 * write a second one either.
 */

import * as observability from '@/db/repositories/observability';
import type { TenantScope } from '@/db/repositories/scope';
import { toIso } from '@/domain/dates';
import { recordsEngineOutage } from '@/domain/intent-limits';
import type { IntentEngineFailure } from '@/integrations';

/** The `where` of the errors row. */
export const ENGINE_UNAVAILABLE_ERROR = 'intent.engine_unavailable';

export function recordEngineOutage(scope: TenantScope, failure: IntentEngineFailure, now: Date): void {
  const last = observability.latestError(scope, ENGINE_UNAVAILABLE_ERROR);
  if (!recordsEngineOutage(last === null ? null : new Date(last.at), now)) return;
  observability.recordError(scope, {
    where: ENGINE_UNAVAILABLE_ERROR,
    message: `The intent box is hidden: the intent engine gave no answer. ${failure.message}`,
    severity: 'warn',
    context: { reason: failure.reason, status: failure.status ?? null },
    at: toIso(now),
  });
}
