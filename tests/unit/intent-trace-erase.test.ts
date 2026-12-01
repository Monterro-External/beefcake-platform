/**
 * User story 52: a leaving tenant's traces are removable in one call by its
 * tenant id (the traces' `userId`). The fake trace log, the live one with an
 * injected `fetch` (never a real Langfuse), and the job an engineer runs by
 * hand with `--tenant`.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type StoredTrace, createFakeTraceLog, createIntegrations, createLiveTraceLog } from '@/integrations';
import { intentLogEraseTenantJob } from '@/jobs/intent-log-erase-tenant';
import { runAsyncJob } from '@/jobs/runner';
import { type TestDb, createTestDb } from '../helpers/test-db';

const KEYS = { baseUrl: 'https://langfuse.test', publicKey: 'pk-test', secretKey: 'sk-test' };

const trace = (id: string, userId: string): StoredTrace => ({
  id,
  name: 'intent.ask',
  at: '2026-08-26T08:00:00.000Z',
  userId,
});

const TRACES = [trace('a1', 'ten_a'), trace('b1', 'ten_b'), trace('a2', 'ten_a')];

describe("erasing a tenant's traces from the fake trace log", () => {
  it("deletes that tenant's traces and no other's, and says how many", async () => {
    const traceLog = createFakeTraceLog({ traces: TRACES });
    expect(await traceLog.deleteTenantTraces('ten_a')).toEqual({ ok: true, deleted: 2 });
    expect(traceLog.stored.map((stored) => stored.id)).toEqual(['b1']);
  });

  it('is nothing to delete a second time', async () => {
    const traceLog = createFakeTraceLog({ traces: TRACES });
    await traceLog.deleteTenantTraces('ten_a');
    expect(await traceLog.deleteTenantTraces('ten_a')).toEqual({ ok: true, deleted: 0 });
  });

  it('fails, without throwing, when the trace log is down', async () => {
    const traceLog = createFakeTraceLog({ traces: TRACES, unavailable: true });
    expect(await traceLog.deleteTenantTraces('ten_a')).toMatchObject({ ok: false });
  });
});

interface Sent {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

function langfuse(pages: readonly (readonly { id: string }[])[], fail: 'list' | 'delete' | null = null) {
  const sent: Sent[] = [];
  const send = async (url: string, init: RequestInit): Promise<Response> => {
    const method = init.method ?? 'GET';
    sent.push({ method, url, body: init.body === undefined ? null : JSON.parse(String(init.body)) });
    if (method === 'GET') {
      if (fail === 'list') return new Response('', { status: 500 });
      const page = Number(new URL(url).searchParams.get('page'));
      const rows = pages[page - 1] ?? [];
      return Response.json({
        data: rows.map((row) => ({ ...row, name: 'intent.ask', timestamp: '2026-08-26T08:00:00.000Z' })),
        meta: { page, totalPages: pages.length },
      });
    }
    if (fail === 'delete') return new Response('', { status: 503 });
    return Response.json({ message: 'deleted' });
  };
  return { sent, send };
}

describe("erasing a tenant's traces from Langfuse", () => {
  it('lists the traces filed under the tenant id, page by page, and deletes them', async () => {
    const api = langfuse([[{ id: 'a1' }, { id: 'a2' }], [{ id: 'a3' }]]);
    const traceLog = createLiveTraceLog({ ...KEYS, fetch: api.send });

    expect(await traceLog.deleteTenantTraces('ten_a')).toEqual({ ok: true, deleted: 3 });

    const lists = api.sent.filter((sent) => sent.method === 'GET');
    expect(lists).toHaveLength(2);
    expect(new URL(lists[0]?.url ?? '').searchParams.get('userId')).toBe('ten_a');
    const deletes = api.sent.filter((sent) => sent.method === 'DELETE');
    expect(deletes.map((sent) => sent.body)).toEqual([{ traceIds: ['a1', 'a2', 'a3'] }]);
    expect(deletes[0]?.url).toBe('https://langfuse.test/api/public/traces');
  });

  it('sends no delete when the tenant has no traces', async () => {
    const api = langfuse([[]]);
    expect(await createLiveTraceLog({ ...KEYS, fetch: api.send }).deleteTenantTraces('ten_a')).toEqual({
      ok: true,
      deleted: 0,
    });
    expect(api.sent.filter((sent) => sent.method === 'DELETE')).toEqual([]);
  });

  it('fails, without throwing, when Langfuse cannot list or delete', async () => {
    const listing = langfuse([[{ id: 'a1' }]], 'list');
    expect(await createLiveTraceLog({ ...KEYS, fetch: listing.send }).deleteTenantTraces('ten_a')).toMatchObject({
      ok: false,
    });
    const deleting = langfuse([[{ id: 'a1' }]], 'delete');
    expect(await createLiveTraceLog({ ...KEYS, fetch: deleting.send }).deleteTenantTraces('ten_a')).toMatchObject({
      ok: false,
    });
  });
});

describe("the job that erases a tenant's traces", () => {
  let db: TestDb;
  beforeEach(() => {
    db = createTestDb();
  });
  afterEach(() => {
    db.cleanup();
  });

  const run = (traceLog: ReturnType<typeof createFakeTraceLog>, over: { tenantId?: string; dryRun?: boolean }) =>
    runAsyncJob(intentLogEraseTenantJob, {
      now: new Date('2026-08-26T08:00:00.000Z'),
      quiet: true,
      db: db.db,
      integrations: { ...createIntegrations({ env: {} }), traceLog },
      ...over,
    });

  it("erases the named tenant's traces", async () => {
    const traceLog = createFakeTraceLog({ traces: TRACES });
    const result = await run(traceLog, { tenantId: 'ten_a' });
    expect(result.summary).toEqual({ tracesDeleted: 2 });
    expect(traceLog.stored.map((stored) => stored.id)).toEqual(['b1']);
  });

  it('erases nothing on a dry run', async () => {
    const traceLog = createFakeTraceLog({ traces: TRACES });
    await run(traceLog, { tenantId: 'ten_a', dryRun: true });
    expect(traceLog.stored).toHaveLength(3);
  });

  it('refuses to run without a tenant', async () => {
    await expect(run(createFakeTraceLog({ traces: TRACES }), {})).rejects.toThrow(/--tenant/);
  });
});
