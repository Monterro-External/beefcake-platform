/**
 * Intent log retention: nightly, delete the intent box's traces older than 30
 * days from the trace log (Langfuse; ADR-0010, BCPLA-98).
 *
 * The one job that awaits an outside service, so it is an `onceAsync` job run
 * by `runAsyncJob()`. It is fleet-wide: traces are filed under tenant ids, but
 * the 30 days are the same for every tenant.
 *
 * Idempotent (ADR-0006): the work is derived from what the trace log holds at
 * `now`, so a second run finds nothing left, and deleting a trace that is
 * already gone is not a failure. Langfuse deletes asynchronously and may list
 * a deleted trace once more; it is then deleted once more. A failed listing or
 * delete fails the run, and the next night picks up the same traces.
 *
 * With the fake trace log (no `INTENT_ENGINE=live`, or a Langfuse setting
 * missing) there is nothing to delete and the run says so.
 */

import { INTENT_ASK_TRACE, TRACE_RETENTION_DAYS, isPastRetention, retentionCutoff } from '@/domain/intent-log';
import type { Job, JobSummary } from './runner';

export interface IntentLogRetentionSummary extends JobSummary {
  /** Traces older than the retention at `now`. */
  tracesPastRetention: number;
  tracesDeleted: number;
}

export const intentLogRetentionJob: Job<IntentLogRetentionSummary> = {
  name: 'intent-log-retention',
  describe: `Delete the intent box's Langfuse traces older than ${TRACE_RETENTION_DAYS} days.`,

  async onceAsync({ now, integrations, dryRun, log }) {
    const { traceLog } = integrations;
    const listed = await traceLog.tracesBefore({ name: INTENT_ASK_TRACE, before: retentionCutoff(now) });
    if (!listed.ok) throw new Error(`Could not list traces in ${traceLog.name}: ${listed.message}`);

    // The trace log was asked for the right traces; what is deleted is still decided here.
    const ids = listed.traces
      .filter((trace) => trace.name === INTENT_ASK_TRACE && isPastRetention(trace.at, now))
      .map((trace) => trace.id);
    const summary: IntentLogRetentionSummary = { tracesPastRetention: ids.length, tracesDeleted: 0 };
    log(`  ${traceLog.name}: ${ids.length} trace(s) older than ${TRACE_RETENTION_DAYS} days`);
    if (dryRun || ids.length === 0) return summary;

    const deleted = await traceLog.deleteTraces(ids);
    if (!deleted.ok) throw new Error(`Could not delete traces in ${traceLog.name}: ${deleted.message}`);
    summary.tracesDeleted = ids.length;
    return summary;
  },
};
