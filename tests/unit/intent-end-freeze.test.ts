/**
 * End a freeze (BCPLA-100), added as a description, a registry entry and a
 * preview only. Through the ask, against a seeded database and the
 * deterministic fake engine. No network.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { askIntents } from '@/app/(tenant)/app/_intent/ask';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import { tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import { addDays } from '@/domain/dates';
import { FREEZE_REMOVAL_REFUSAL_TEXTS } from '@/domain/freezes';
import type { IntentCard } from '@/domain/intents';
import { createIntegrations } from '@/integrations';

let dir: string;
let connection: Connection;
let puls: string;

const NOW = '2026-08-26T08:00:00.000Z';
const END = 'End a freeze';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-end-freeze-'));
  const path = join(dir, 'intent-end-freeze.db');
  runMigrations(path);
  connection = openDatabase(path);
  seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-end-freeze-test', scale: SCALES.tiny });
  puls = (connection.sqlite.prepare('select id from tenants where name = ?').get('Puls Träning') as { id: string }).id;
  tenantsRepo.setSetting(tenantScope(puls, { db: connection.db }), 'flag_intent_box', 'true', NOW);

  // Names the seed cannot draw. Days are counted from the seeded today.
  addMember('sara', 'Sara Lind', '2027-03-31', [{ from: -10, to: 50 }]);
  addMember('ulla', 'Ulla Kommande', '2027-03-31', [{ from: -200, to: -170 }, { from: 30, to: 59 }, { from: 90, to: 119 }]);
  addMember('sista', 'Siv Sistadag', null, [{ from: -20, to: 0 }]);
  addMember('aldrig', 'Agda Ofrusen', null, []);
});

afterAll(() => {
  connection.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

function addMember(key: string, name: string, bindingUntil: string | null, freezes: { from: number; to: number }[]): void {
  const { sqlite } = connection;
  const site = sqlite.prepare('select id from sites where tenant_id = ? order by id limit 1').get(puls) as { id: string };
  const plan = sqlite.prepare('select id from plans where tenant_id = ? order by id limit 1').get(puls) as { id: string };
  sqlite
    .prepare(
      `insert into members (id, tenant_id, home_site_id, name, email, phone, status, card_id, birth_year, joined_on, created_at)
       values (?, ?, ?, ?, ?, '+46700000000', 'active', ?, 1990, '2024-03-01', ?)`,
    )
    .run(`mem_end${key}`, puls, site.id, name, `${key}@example.se`, `card_end${key}`, NOW);
  sqlite
    .prepare(
      `insert into subscriptions (id, tenant_id, member_id, plan_id, status, started_on, binding_until, created_at)
       values (?, ?, ?, ?, 'active', '2024-03-01', ?, ?)`,
    )
    .run(`sub_end${key}`, puls, `mem_end${key}`, plan.id, bindingUntil, NOW);
  freezes.forEach((freeze, index) => {
    sqlite
      .prepare(
        `insert into freezes (id, tenant_id, subscription_id, starts_on, ends_on, months, reason, created_at)
         values (?, ?, ?, ?, ?, 2, 'travel', ?)`,
      )
      .run(`frz_end${key}${index}`, puls, `sub_end${key}`, addDays(PINNED_TODAY, freeze.from), addDays(PINNED_TODAY, freeze.to), NOW);
  });
}

async function first(text: string): Promise<IntentCard | undefined> {
  const outcome = await askIntents(
    tenantScope(puls, { db: connection.db }),
    { text, role: 'front_desk', today: PINNED_TODAY },
    createIntegrations(),
  );
  if ('aborted' in outcome || !outcome.available) throw new Error('the ask gave no answer');
  return outcome.cards[0];
}

describe('the End a freeze intent card', () => {
  it('ends the member’s current freeze today and gives the binding date back', async () => {
    const card = await first("end sara lind's freeze");
    expect(card).toMatchObject({ name: END, area: 'Members', kind: 'do', refusal: null, confirm: { freezeId: 'frz_endsara0' } });
    expect(card?.fields[0]).toMatchObject({ id: 'member', state: 'filled', value: 'mem_endsara' });
    expect(card?.consequence).toContain('ends today');
    // 50 days after today are no longer frozen: 31 March 2027 moves back to 9 February 2027.
    expect(card?.consequence).toMatch(/binding period moves back from .*2027 to 9 feb\.? 2027/i);
  });

  it('ends the next upcoming freeze when none is current, removing it whole', async () => {
    const card = await first('end ulla kommande freeze');
    expect(card).toMatchObject({ name: END, refusal: null, confirm: { freezeId: 'frz_endulla1' } });
    expect(card?.consequence).toContain('has not started and is removed');
  });

  it('refuses a freeze on its last day in the member page’s words, with no Confirm', async () => {
    const card = await first('end siv sistadag freeze');
    expect(card).toMatchObject({ name: END, refusal: FREEZE_REMOVAL_REFUSAL_TEXTS.ends_today, confirm: null });
  });

  it('says so when the member has no freeze to end', async () => {
    const card = await first('end agda ofrusen freeze');
    expect(card).toMatchObject({ name: END, refusal: 'Agda Ofrusen has no freeze to end.', confirm: null });
  });

  it('leaves freezing to the Freeze a subscription card', async () => {
    expect((await first('freeze sara lind 2 months injury'))?.name).toBe('Freeze a subscription');
  });
});
