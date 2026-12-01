/**
 * An intent engine outage hides the box for the tenant's staff, and leaves one
 * `errors` row for support: not one per ask, at most one per tenant every
 * `ENGINE_OUTAGE_REPEAT_MS`. A seeded database and the fake engine.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { askIntents } from '@/app/(tenant)/app/_intent/ask';
import { ENGINE_UNAVAILABLE_ERROR } from '@/app/(tenant)/app/_intent/engine-outage';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import * as observability from '@/db/repositories/observability';
import { tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import { ENGINE_OUTAGE_REPEAT_MS, recordsEngineOutage } from '@/domain/intent-limits';
import { type FakeIntentScript, createIntegrations } from '@/integrations';

const NOW = new Date('2026-08-26T08:00:00.000Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);

describe('when an intent engine outage is recorded', () => {
  it('records the first outage a tenant has', () => {
    expect(recordsEngineOutage(null, NOW)).toBe(true);
  });

  it('records no second one until the repeat time has passed since the last', () => {
    expect(recordsEngineOutage(NOW, later(ENGINE_OUTAGE_REPEAT_MS - 1))).toBe(false);
    expect(recordsEngineOutage(NOW, later(ENGINE_OUTAGE_REPEAT_MS))).toBe(true);
  });

  it('records none when the clock went backwards', () => {
    expect(recordsEngineOutage(later(1_000), NOW)).toBe(false);
  });
});

let dir: string;
let connection: Connection;
let puls: string;
let nordic: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-outage-'));
  const path = join(dir, 'intent-outage.db');
  runMigrations(path);
  connection = openDatabase(path);
  seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-outage-test', scale: SCALES.tiny });
  puls = tenantId('Puls Träning');
  nordic = tenantId('Nordic Fitness Group');
  for (const tenant of [puls, nordic]) tenantsRepo.setSetting(scopeFor(tenant), 'flag_intent_box', 'true', NOW.toISOString());
});

beforeEach(() => {
  connection.sqlite.prepare('delete from errors where "where" = ?').run(ENGINE_UNAVAILABLE_ERROR);
});

afterAll(() => {
  connection.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

function tenantId(name: string): string {
  return (connection.sqlite.prepare('select id from tenants where name = ?').get(name) as { id: string }).id;
}

function scopeFor(id: string) {
  return tenantScope(id, { db: connection.db });
}

function outageErrors(tenant: string) {
  return observability.listErrors(scopeFor(tenant)).filter((row) => row.where === ENGINE_UNAVAILABLE_ERROR);
}

async function ask(over: { tenant?: string; now?: Date; script?: FakeIntentScript; signal?: AbortSignal } = {}) {
  const { tenant = puls, now = NOW, script = { unavailable: ['decide'] }, signal } = over;
  return askIntents(
    scopeFor(tenant),
    { text: 'freeze a subscription', role: 'front_desk', today: PINNED_TODAY, now, signal },
    createIntegrations({ env: {}, intentScript: script }),
    new Map(),
  );
}

describe('an intent engine outage at the ask', () => {
  it('hides the box and writes one warning for support', async () => {
    expect(await ask()).toEqual({ available: false });
    const rows = outageErrors(puls);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ severity: 'warn', at: NOW.toISOString() });
    expect(rows[0]?.message).toMatch(/intent box is hidden/i);
  });

  it('writes no second warning for the asks that follow within the repeat time', async () => {
    await ask();
    await ask({ now: later(60_000) });
    await ask({ now: later(ENGINE_OUTAGE_REPEAT_MS - 1) });
    expect(outageErrors(puls)).toHaveLength(1);
    await ask({ now: later(ENGINE_OUTAGE_REPEAT_MS) });
    expect(outageErrors(puls)).toHaveLength(2);
  });

  it('writes a warning per tenant', async () => {
    await ask();
    await ask({ tenant: nordic });
    expect(outageErrors(puls)).toHaveLength(1);
    expect(outageErrors(nordic)).toHaveLength(1);
  });

  it('writes nothing when the intent engine answers', async () => {
    expect(await ask({ script: {} })).toMatchObject({ available: true });
    expect(outageErrors(puls)).toHaveLength(0);
  });

  it('writes nothing for an ask a newer one replaced', async () => {
    const abort = new AbortController();
    abort.abort();
    expect(await ask({ signal: abort.signal })).toEqual({ aborted: true });
    expect(outageErrors(puls)).toHaveLength(0);
  });
});
