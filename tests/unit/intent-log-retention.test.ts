/**
 * The intent log retention job (BCPLA-98, ADR-0006): traces older than 30 days
 * are deleted from the trace log, nothing younger is, and a second run is
 * harmless. Against an empty migrated database and the fake trace log.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { INTENT_ASK_TRACE } from '@/domain/intent-log';
import { type FakeTraceLog, type StoredTrace, createFakeTraceLog, createIntegrations } from '@/integrations';
import { intentLogRetentionJob } from '@/jobs/intent-log-retention';
import { paymentRunJob } from '@/jobs/payment-run';
import { runAsyncJob, runJob } from '@/jobs/runner';
import { type TestDb, createTestDb } from '../helpers/test-db';

let db: TestDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(() => {
  db.cleanup();
});

const NOW = new Date('2026-03-31T02:00:00.000Z');

const trace = (id: string, at: string, name: string = INTENT_ASK_TRACE): StoredTrace => ({ id, name, at });

/** 30 days before NOW is 2026-03-01T02:00Z. */
const TRACES = [
  trace('long-gone', '2026-01-15T10:00:00.000Z'),
  trace('just-past', '2026-03-01T01:59:59.999Z'),
  trace('exactly-30-days', '2026-03-01T02:00:00.000Z'),
  trace('yesterday', '2026-03-30T10:00:00.000Z'),
  trace('experiment', '2026-01-15T10:00:00.000Z', 'intent.measure'),
];

function run(traceLog: FakeTraceLog, over: { now?: Date; dryRun?: boolean } = {}) {
  return runAsyncJob(intentLogRetentionJob, {
    now: over.now ?? NOW,
    dryRun: over.dryRun ?? false,
    quiet: true,
    db: db.db,
    integrations: { ...createIntegrations({ env: {} }), traceLog },
  });
}

const ids = (traceLog: FakeTraceLog): string[] => traceLog.stored.map((stored) => stored.id);

function jobRuns(): { status: string; summary_json: string; started_at: string }[] {
  return db.sqlite
    .prepare("select status, summary_json, started_at from job_runs where job = 'intent-log-retention' order by rowid")
    .all() as { status: string; summary_json: string; started_at: string }[];
}

describe('the intent log retention job', () => {
  it('deletes only the traces older than 30 days', async () => {
    const traceLog = createFakeTraceLog({ traces: TRACES });
    const result = await run(traceLog);

    expect(ids(traceLog)).toEqual(['exactly-30-days', 'yesterday', 'experiment']);
    expect(result.summary).toEqual({ tracesPastRetention: 2, tracesDeleted: 2 });
  });

  it('leaves traces that are not asks of the intent box, however old', async () => {
    const traceLog = createFakeTraceLog({ traces: TRACES });
    await run(traceLog);

    expect(ids(traceLog)).toContain('experiment');
  });

  it('is safe to run twice', async () => {
    const traceLog = createFakeTraceLog({ traces: TRACES });
    await run(traceLog);
    const second = await run(traceLog);

    expect(ids(traceLog)).toEqual(['exactly-30-days', 'yesterday', 'experiment']);
    expect(second.summary).toEqual({ tracesPastRetention: 0, tracesDeleted: 0 });
    expect(traceLog.deletes).toHaveLength(1);
    expect(jobRuns().map((row) => row.status)).toEqual(['completed', 'completed']);
  });

  it('takes now from the job context, so a later night deletes what has aged since', async () => {
    const traceLog = createFakeTraceLog({ traces: TRACES });
    await run(traceLog, { now: new Date('2026-04-29T11:00:00.000Z') });

    expect(ids(traceLog)).toEqual(['experiment']);
  });

  it('counts across the 29th of February in a leap year', async () => {
    const traceLog = createFakeTraceLog({
      traces: [trace('feb-29-early', '2028-02-29T01:00:00.000Z'), trace('feb-29-late', '2028-02-29T03:00:00.000Z')],
    });
    await run(traceLog, { now: new Date('2028-03-30T02:00:00.000Z') });

    expect(ids(traceLog)).toEqual(['feb-29-late']);
  });

  it('deletes nothing on a dry run, and says how many it would', async () => {
    const traceLog = createFakeTraceLog({ traces: TRACES });
    const result = await run(traceLog, { dryRun: true });

    expect(traceLog.stored).toHaveLength(5);
    expect(result.summary).toEqual({ tracesPastRetention: 2, tracesDeleted: 0 });
  });

  it('records the run in job_runs at the given now', async () => {
    await run(createFakeTraceLog({ traces: TRACES }));

    expect(jobRuns()).toEqual([
      { status: 'completed', summary_json: '{"tracesPastRetention":2,"tracesDeleted":2}', started_at: NOW.toISOString() },
    ]);
  });

  it('fails the run when the trace log is down, and deletes nothing', async () => {
    const traceLog = createFakeTraceLog({ traces: TRACES, unavailable: true });

    await expect(run(traceLog)).rejects.toThrow('Could not list traces');
    expect(traceLog.stored).toHaveLength(5);
    expect(jobRuns().map((row) => row.status)).toEqual(['failed']);
  });

  it('has nothing to delete with the fake trace log a development run gets', async () => {
    const result = await runAsyncJob(intentLogRetentionJob, { now: NOW, quiet: true, db: db.db });

    expect(result.summary).toEqual({ tracesPastRetention: 0, tracesDeleted: 0 });
  });
});

describe('the job runner', () => {
  it('refuses to run a job that awaits an outside service synchronously', () => {
    expect(() => runJob(intentLogRetentionJob, { now: NOW, quiet: true, db: db.db })).toThrow(TypeError);
    expect(jobRuns()).toEqual([]);
  });

  it('refuses to run a synchronous job through the asynchronous path', async () => {
    await expect(runAsyncJob(paymentRunJob, { now: NOW, quiet: true, db: db.db })).rejects.toThrow(TypeError);
  });
});
