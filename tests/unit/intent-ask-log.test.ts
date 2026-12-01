/**
 * Logging an ask of the intent box (BCPLA-98): recorded while the ask is
 * answered, sent only when the route says so after the response, masked, and
 * never able to change or delay the answer. Against a seeded database, the
 * fake engine and the fake trace log. No network.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { askIntents } from '@/app/(tenant)/app/_intent/ask';
import { recordAsk } from '@/app/(tenant)/app/_intent/log';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import { tenantScope } from '@/db/repositories/scope';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import { type FakeIntentScript, type FakeTraceLogOptions, createFakeTraceLog, createIntegrations } from '@/integrations';

let dir: string;
let connection: Connection;
let puls: string;
let member: { name: string; email: string; phone: string };

const AT = new Date('2026-08-26T08:00:00.000Z');

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-log-'));
  const path = join(dir, 'intent-log.db');
  runMigrations(path);
  connection = openDatabase(path);
  seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-log-test', scale: SCALES.tiny });
  const { sqlite } = connection;
  puls = (sqlite.prepare('select id from tenants where name = ?').get('Puls Träning') as { id: string }).id;
  member = sqlite
    .prepare("select name, email, phone from members where tenant_id = ? and status != 'former' order by id limit 1")
    .get(puls) as typeof member;
});

afterAll(() => {
  connection.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

/** One ask as the route makes it, with the answer and the log not yet sent. */
async function ask(text: string, over: { script?: FakeIntentScript; log?: FakeTraceLogOptions; signal?: AbortSignal } = {}) {
  const scope = tenantScope(puls, { db: connection.db, actorId: 'usr_frontdesk', actorRole: 'front_desk' });
  const recorder = recordAsk();
  const traceLog = createFakeTraceLog(over.log);
  const integrations = createIntegrations({ env: {}, intentScript: over.script, onIntentCall: recorder.onIntentCall });
  const outcome = await askIntents(
    scope,
    { text, role: 'front_desk', today: PINNED_TODAY, signal: over.signal, onLookup: recorder.onLookup },
    integrations,
  );
  const log = (): Promise<void> =>
    recorder.log({ id: 'trace-1', scope, text, at: AT, outcome, versions: integrations.intent.versions, traceLog });
  return { outcome, traceLog, log };
}

describe('logging an ask', () => {
  it('sends nothing while the ask is answered, and one trace once the route logs after the response', async () => {
    const { traceLog, log } = await ask('freeze a subscription');
    expect(traceLog.sent).toHaveLength(0);

    await log();
    expect(traceLog.sent).toHaveLength(1);
  });

  it('files the trace under the tenant id, with the staff user in metadata', async () => {
    const { traceLog, log } = await ask('freeze a subscription');
    await log();

    const trace = traceLog.sent[0];
    expect(trace?.id).toBe('trace-1');
    expect(trace?.userId).toBe(puls);
    expect(trace?.at).toBe('2026-08-26T08:00:00.000Z');
    expect(trace?.metadata.staff_user_id).toBe('usr_frontdesk');
    expect(trace?.metadata.intent).toBe('freeze-subscription');
    expect(trace?.metadata.model_versions).toEqual({ decide: 'fake', read: 'fake' });
    // A first pause: step 1 chooses, step 2 fills the new winner's fields (ADR-0011).
    expect(trace?.calls).toMatchObject([
      { model: 'decide', version: 'fake', ok: true },
      { model: 'decide', version: 'fake', ok: true },
    ]);
  });

  it('masks the member the typed words found, their email address and their phone number', async () => {
    const { traceLog, log } = await ask(`freeze ${member.name} 2 months ${member.email} ${member.phone}`);
    await log();

    const trace = traceLog.sent[0];
    expect(trace?.input).toBe('freeze [member] 2 months [email] [phone]');
    const sent = JSON.stringify(trace);
    expect(sent).not.toContain(member.name);
    expect(sent).not.toContain(member.email);
    expect(sent).not.toContain(member.phone);
  });

  it('leaves the answer as it was when the trace log is down', async () => {
    const { outcome, traceLog, log } = await ask('freeze a subscription', { log: { unavailable: true } });
    const before = JSON.stringify(outcome);

    await expect(log()).resolves.toBeUndefined();
    expect(traceLog.sent).toHaveLength(0);
    expect(JSON.stringify(outcome)).toBe(before);
    expect(outcome).toMatchObject({ available: true });
  });

  it('drops the log when the trace log throws', async () => {
    const { outcome, log } = await ask('freeze a subscription', { log: { throws: true } });

    await expect(log()).resolves.toBeUndefined();
    expect(outcome).toMatchObject({ available: true });
  });

  it('logs an ask the engine did not answer as unavailable', async () => {
    const { traceLog, log } = await ask('freeze a subscription', { script: { unavailable: ['decide'] } });
    await log();

    expect(traceLog.sent[0]?.metadata.available).toBe(false);
    expect(traceLog.sent[0]?.calls).toMatchObject([{ model: 'decide', ok: false, reason: 'unavailable' }]);
  });

  it('logs nothing for an ask that never reached the engine', async () => {
    const { traceLog, log } = await ask('   ');
    await log();

    expect(traceLog.sent).toHaveLength(0);
  });

  it('logs nothing for an ask a newer one replaced', async () => {
    const replaced = new AbortController();
    replaced.abort();
    const { outcome, traceLog, log } = await ask('freeze a subscription', { signal: replaced.signal });
    await log();

    expect(outcome).toEqual({ aborted: true });
    expect(traceLog.sent).toHaveLength(0);
  });
});
