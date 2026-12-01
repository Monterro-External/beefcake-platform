/**
 * The daily ask cap at the ask seam (AC19, BCPLA-94): at most 5,000 asks per
 * tenant per local day, the box unavailable above that, and one `errors` row.
 * A seeded database and the fake engine; the count is handed in, so no test
 * makes 5,000 asks.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type AskInput, askIntents } from '@/app/(tenant)/app/_intent/ask';
import { type AskCounts, DAILY_CAP_ERROR } from '@/app/(tenant)/app/_intent/ask-cap';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import * as observability from '@/db/repositories/observability';
import { tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import { addDays } from '@/domain/dates';
import { type FakeIntentEngine, createIntegrations } from '@/integrations';

let dir: string;
let connection: Connection;
let puls: string;
let nordic: string;

const NOW = new Date('2026-08-26T08:00:00.000Z');
const TOMORROW = addDays(PINNED_TODAY, 1);

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-cap-'));
  const path = join(dir, 'intent-cap.db');
  runMigrations(path);
  connection = openDatabase(path);
  seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-cap-test', scale: SCALES.tiny });
  puls = tenantId('Puls Träning');
  nordic = tenantId('Nordic Fitness Group');
  for (const tenant of [puls, nordic]) tenantsRepo.setSetting(scopeFor(tenant), 'flag_intent_box', 'true', NOW.toISOString());
});

beforeEach(() => {
  connection.sqlite.prepare('delete from errors where "where" = ?').run(DAILY_CAP_ERROR);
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

function capErrors(tenant: string) {
  return observability.listErrors(scopeFor(tenant)).filter((row) => row.where === DAILY_CAP_ERROR);
}

async function ask(counts: AskCounts, over: Partial<AskInput> & { tenant?: string } = {}) {
  const { tenant = puls, ...input } = over;
  const integrations = createIntegrations({ env: {} });
  const outcome = await askIntents(
    scopeFor(tenant),
    { text: 'freeze a subscription', role: 'front_desk', today: PINNED_TODAY, now: NOW, ...input },
    integrations,
    counts,
  );
  if ('aborted' in outcome) throw new Error('the ask was aborted');
  return { available: outcome.available, decides: (integrations.intent as FakeIntentEngine).calls.length };
}

describe('the daily ask cap', () => {
  it('counts each ask that reaches the intent engine against the tenant and its local day', async () => {
    const counts: AskCounts = new Map();
    await ask(counts);
    await ask(counts);
    expect(counts.get(puls)).toEqual({ day: PINNED_TODAY, asks: 2 });
  });

  it('does not count empty text, which asks nothing', async () => {
    const counts: AskCounts = new Map();
    await ask(counts, { text: '   ' });
    expect(counts.get(puls)).toBeUndefined();
  });

  it('answers ask number 5,000 as usual', async () => {
    const counts: AskCounts = new Map([[puls, { day: PINNED_TODAY, asks: 4999 }]]);
    // A first pause: step 1 chooses Freeze, step 2 fills its fields (ADR-0011).
    expect(await ask(counts)).toEqual({ available: true, decides: 2 });
    expect(capErrors(puls)).toHaveLength(0);
  });

  it('answers ask number 5,001 as unavailable without asking the engine, and writes an errors row', async () => {
    const counts: AskCounts = new Map([[puls, { day: PINNED_TODAY, asks: 5000 }]]);
    expect(await ask(counts)).toEqual({ available: false, decides: 0 });

    const rows = capErrors(puls);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tenantId: puls, severity: 'warn', at: NOW.toISOString() });
    expect(JSON.parse(rows[0]?.contextJson ?? '{}')).toEqual({ day: PINNED_TODAY, cap: 5000 });
  });

  it('writes one errors row however many asks follow that day', async () => {
    const counts: AskCounts = new Map([[puls, { day: PINNED_TODAY, asks: 5000 }]]);
    for (let i = 0; i < 4; i += 1) expect((await ask(counts)).available).toBe(false);
    expect(capErrors(puls)).toHaveLength(1);
  });

  it('caps one tenant only', async () => {
    const counts: AskCounts = new Map([[puls, { day: PINNED_TODAY, asks: 5000 }]]);
    await ask(counts);
    expect((await ask(counts, { tenant: nordic })).available).toBe(true);
    expect(capErrors(nordic)).toHaveLength(0);
  });

  it("answers again after midnight where the tenant is, and a second day's cap gets its own row", async () => {
    const counts: AskCounts = new Map([[puls, { day: PINNED_TODAY, asks: 5000 }]]);
    await ask(counts);

    const nextDay = new Date('2026-08-27T07:00:00.000Z');
    expect(await ask(counts, { today: TOMORROW, now: nextDay })).toEqual({ available: true, decides: 2 });
    expect(counts.get(puls)).toEqual({ day: TOMORROW, asks: 1 });

    counts.set(puls, { day: TOMORROW, asks: 5000 });
    await ask(counts, { today: TOMORROW, now: nextDay });
    expect(capErrors(puls)).toHaveLength(2);
  });

  it('stays capped for the day in a server process that has just started, without a second row', async () => {
    await ask(new Map([[puls, { day: PINNED_TODAY, asks: 5000 }]]));

    const restarted: AskCounts = new Map();
    expect(await ask(restarted)).toEqual({ available: false, decides: 0 });
    expect(capErrors(puls)).toHaveLength(1);
    // The next local day the restarted process answers again.
    expect((await ask(restarted, { today: TOMORROW })).available).toBe(true);
  });

  it('is not counted while the intent box is off for the tenant', async () => {
    tenantsRepo.setSetting(scopeFor(nordic), 'flag_intent_box', 'false', NOW.toISOString());
    try {
      const counts: AskCounts = new Map();
      expect((await ask(counts, { tenant: nordic })).available).toBe(false);
      expect(counts.get(nordic)).toBeUndefined();
    } finally {
      tenantsRepo.setSetting(scopeFor(nordic), 'flag_intent_box', 'true', NOW.toISOString());
    }
  });
});
