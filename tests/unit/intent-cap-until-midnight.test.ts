/**
 * AC19: above the daily ask cap the intent box is hidden for the tenant until
 * midnight in its timezone. The page load reads "capped today" from the
 * `errors` row, and the capped answer says how long until the tenant's next
 * local day, so the hidden box does not ask again before then.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { askIntents } from '@/app/(tenant)/app/_intent/ask';
import { type AskCounts, isCappedOn } from '@/app/(tenant)/app/_intent/ask-cap';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import { tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import { addDays } from '@/domain/dates';
import { msUntilNextLocalDay } from '@/domain/intent-limits';
import { createIntegrations } from '@/integrations';

describe('the time until the next local day', () => {
  it('is the time to midnight where the tenant is, not in UTC', () => {
    // 23:30 in Stockholm (UTC+1) on 28 February of a leap year: 29 February starts in 30 minutes.
    expect(msUntilNextLocalDay(new Date('2028-02-28T22:30:00.000Z'), 'Europe/Stockholm')).toBe(30 * 60_000);
  });

  it('crosses a month end', () => {
    // 23:00 in Helsinki (UTC+2) on 30 November: 1 December starts in an hour.
    expect(msUntilNextLocalDay(new Date('2026-11-30T21:00:00.000Z'), 'Europe/Helsinki')).toBe(60 * 60_000);
  });

  it('is a whole day at local midnight', () => {
    expect(msUntilNextLocalDay(new Date('2026-12-31T23:00:00.000Z'), 'Europe/Oslo')).toBe(24 * 60 * 60_000);
  });
});

let dir: string;
let connection: Connection;
let puls: string;
const NOW = new Date('2026-08-26T20:00:00.000Z');

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-midnight-'));
  const path = join(dir, 'intent-midnight.db');
  runMigrations(path);
  connection = openDatabase(path);
  seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-midnight-test', scale: SCALES.tiny });
  puls = (connection.sqlite.prepare('select id from tenants where name = ?').get('Puls Träning') as { id: string }).id;
  tenantsRepo.setSetting(scope(), 'flag_intent_box', 'true', NOW.toISOString());
});

afterAll(() => {
  connection.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

function scope() {
  return tenantScope(puls, { db: connection.db });
}

describe('a tenant over the daily cap', () => {
  it('is answered unavailable with the time until midnight where it is, for the box to wait that long', async () => {
    const counts: AskCounts = new Map([[puls, { day: PINNED_TODAY, asks: 5000 }]]);
    const outcome = await askIntents(
      scope(),
      { text: 'freeze a subscription', role: 'front_desk', today: PINNED_TODAY, now: NOW, timezone: 'Europe/Stockholm' },
      createIntegrations({ env: {} }),
      counts,
    );
    // 22:00 in Stockholm (UTC+2 in August): two hours to midnight.
    expect(outcome).toEqual({ available: false, reaskInMs: 2 * 60 * 60_000 });
  });

  it('is capped for the rest of its local day, and not on the next', () => {
    expect(isCappedOn(scope(), PINNED_TODAY)).toBe(true);
    expect(isCappedOn(scope(), addDays(PINNED_TODAY, 1))).toBe(false);
  });
});
