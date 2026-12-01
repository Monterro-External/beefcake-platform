/**
 * Erase a leaving tenant's intent box traces from the trace log (Langfuse;
 * user story 52 of Spec BCPLA-85, ADR-0010). Not scheduled: an engineer runs
 * it by hand, beside the nightly retention job:
 *
 *   npm run jobs:intent-log-erase-tenant -- --tenant ten_000000b [--dry-run]
 *
 * Every trace of an ask is filed under its tenant id (`userId`), so this is one
 * call, `TraceLog.deleteTenantTraces()`. The tenant id is not checked against
 * the database: a tenant that has left may already be gone from it.
 *
 * Idempotent (ADR-0006): a second run finds nothing left. A failed listing or
 * delete fails the run; run it again. Like the retention job it needs the same
 * environment as the site, or it runs against the fake and erases nothing.
 */

import type { Job, JobSummary } from './runner';

export interface IntentLogEraseTenantSummary extends JobSummary {
  tracesDeleted: number;
}

export const intentLogEraseTenantJob: Job<IntentLogEraseTenantSummary> = {
  name: 'intent-log-erase-tenant',
  describe: "Delete every Langfuse trace of one tenant's intent box. By hand, with --tenant.",

  async onceAsync({ tenantId, integrations, dryRun, log }) {
    if (tenantId === null) throw new Error('Name the tenant whose traces to erase with --tenant <id>.');
    const { traceLog } = integrations;
    if (dryRun) {
      log(`  ${traceLog.name}: would delete every trace of ${tenantId}`);
      return { tracesDeleted: 0 };
    }
    const erased = await traceLog.deleteTenantTraces(tenantId);
    if (!erased.ok) throw new Error(`Could not erase the traces of ${tenantId} in ${traceLog.name}: ${erased.message}`);
    log(`  ${traceLog.name}: ${erased.deleted} trace(s) of ${tenantId} deleted`);
    return { tracesDeleted: erased.deleted };
  },
};
