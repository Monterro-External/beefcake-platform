/**
 * Seam 1 of Spec BCPLA-85: the ask. Typed text, a tenant scope and a role in,
 * ranked intent cards out, against a seeded database and the deterministic
 * fake engine from `createIntegrations()`. No network.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AskInput, askIntents } from '@/app/(tenant)/app/_intent/ask';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import { tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import type { IntentCard } from '@/domain/intents';
import { type FakeIntentEngine, type FakeIntentScript, createIntegrations } from '@/integrations';

let dir: string;
let connection: Connection;
let puls: string;
let nordic: string;

const TEXT = 'freeze sara lind 2 months injury';
const NOW = '2026-08-26T08:00:00.000Z';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-ask-'));
  const path = join(dir, 'intent-ask.db');
  runMigrations(path);
  connection = openDatabase(path);
  seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-ask-test', scale: SCALES.tiny });
  puls = tenantId('Puls Träning');
  nordic = tenantId('Nordic Fitness Group');

  // Names the seed cannot draw, so each test knows exactly who matches.
  addMember(puls, 'sara', 'Sara Lind', { bindingUntil: '2027-03-31' });
  addMember(puls, 'saraq', 'Sara Lindqvist');
  addMember(puls, 'former', 'Zorro Formerson', { status: 'former' });
  addMember(puls, 'frozen', 'Yngve Frostbitten', { freeze: { startsOn: '2026-09-01', endsOn: '2026-09-30' } });
  for (const letter of ['a', 'b', 'c', 'd', 'e', 'f']) addMember(puls, `xq${letter}`, `Xerxes Quux${letter}`);
  addMember(nordic, 'zelda', 'Zelda Wolframsdotter');
  tenantsRepo.setSetting(scopeFor(nordic), 'flag_intent_box', 'true', NOW);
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

function addMember(
  tenant: string,
  key: string,
  name: string,
  over: { status?: string; bindingUntil?: string; freeze?: { startsOn: string; endsOn: string } } = {},
): void {
  const { sqlite } = connection;
  const site = sqlite.prepare('select id from sites where tenant_id = ? order by id limit 1').get(tenant) as { id: string };
  const plan = sqlite.prepare('select id from plans where tenant_id = ? order by id limit 1').get(tenant) as { id: string };
  const id = `${tenant.slice(4, 10)}${key}`;
  sqlite
    .prepare(
      `insert into members (id, tenant_id, home_site_id, name, email, phone, status, card_id, birth_year, joined_on, created_at)
       values (?, ?, ?, ?, ?, '+46700000000', ?, null, 1990, '2024-03-01', ?)`,
    )
    .run(`mem_${id}`, tenant, site.id, name, `${key}@example.se`, over.status ?? 'active', NOW);
  sqlite
    .prepare(
      `insert into subscriptions (id, tenant_id, member_id, plan_id, status, started_on, binding_until, created_at)
       values (?, ?, ?, ?, 'active', '2024-03-01', ?, ?)`,
    )
    .run(`sub_${id}`, tenant, `mem_${id}`, plan.id, over.bindingUntil ?? null, NOW);
  if (over.freeze !== undefined) {
    sqlite
      .prepare(
        `insert into freezes (id, tenant_id, subscription_id, starts_on, ends_on, months, reason, created_at)
         values (?, ?, ?, ?, ?, 1, 'travel', ?)`,
      )
      .run(`frz_${id}`, tenant, `sub_${id}`, over.freeze.startsOn, over.freeze.endsOn, NOW);
  }
}

async function ask(
  text: string,
  over: Partial<AskInput> & { tenant?: string; script?: FakeIntentScript } = {},
): Promise<{ cards: readonly IntentCard[]; available: boolean; engine: FakeIntentEngine }> {
  const { tenant = puls, script, ...input } = over;
  const integrations = createIntegrations({ intentScript: script });
  const outcome = await askIntents(
    scopeFor(tenant),
    { text, role: 'front_desk', today: PINNED_TODAY, ...input },
    integrations,
  );
  if ('aborted' in outcome) throw new Error('the ask was aborted');
  return {
    available: outcome.available,
    cards: outcome.available ? outcome.cards : [],
    engine: integrations.intent as FakeIntentEngine,
  };
}

function field(card: IntentCard | undefined, id: string) {
  const found = card?.fields.find((f) => f.id === id);
  if (found === undefined) throw new Error(`no field ${id}`);
  return found;
}

describe('the ask', () => {
  it('returns the Freeze a subscription card under Members for the freeze text', async () => {
    const { cards } = await ask(TEXT);
    expect(cards.map((c) => [c.area, c.name, c.kind])).toEqual([['Members', 'Freeze a subscription', 'do']]);
  });

  it('fills the member, today as the start date, the length and the reason from the text', async () => {
    const [card] = (await ask(TEXT)).cards;
    expect(card?.fields.map((f) => [f.id, f.state, f.valueLabel])).toEqual([
      ['member', 'filled', 'Sara Lind'],
      ['startsOn', 'filled', PINNED_TODAY],
      ['months', 'filled', '2'],
      ['reason', 'filled', 'Injury'],
    ]);
  });

  it('states the period and the new binding date as the consequence, with what Confirm will send', async () => {
    const [card] = (await ask(TEXT)).cards;
    // Two months from 26 August: frozen to 25 October, 61 days, so 31 March moves to 31 May.
    expect(card?.consequence).toBe(
      "Sara Lind's subscription is frozen from 26 aug 2026 to 25 okt 2026, and runs again from 26 okt 2026. " +
        'The binding period moves from 31 mar 2027 to 31 maj 2027.',
    );
    expect(card?.refusal).toBeNull();
    expect(card?.confirm).toEqual({
      subscriptionId: `sub_${puls.slice(4, 10)}sara`,
      startsOn: PINNED_TODAY,
      months: 2,
      reason: 'injury',
    });
  });

  it('returns no card for off-topic text', async () => {
    const { cards, available } = await ask('order pizza for the office');
    expect(available).toBe(true);
    expect(cards).toEqual([]);
  });

  it('gives no consequence and no Confirm while a required field is missing', async () => {
    const [card] = (await ask('freeze sara lind')).cards;
    expect(field(card, 'reason').state).toBe('skeleton');
    expect(card).toMatchObject({ consequence: null, refusal: null, confirm: null });
  });

  it('refuses in the member page’s words, with no Confirm, when the rules forbid the freeze', async () => {
    const [overlapping] = (await ask('freeze yngve frostbitten 2 months travel')).cards;
    expect(overlapping).toMatchObject({
      refusal: 'The member already has a freeze covering those dates.',
      consequence: null,
      confirm: null,
    });
    const [tooLong] = (await ask('freeze sara lind 9 months travel')).cards;
    expect(tooLong?.refusal).toBe('That is longer than this operator allows.');
  });

  it('keeps a value staff set by hand, and previews with it', async () => {
    const [card] = (
      await ask(TEXT, { pinned: { 'freeze-subscription': { months: '1', startsOn: '2026-08-31' } } })
    ).cards;
    expect(field(card, 'months')).toMatchObject({ value: '1', pinned: true });
    expect(card?.consequence).toContain('frozen from 31 aug 2026 to 29 sep 2026');
    expect(card?.confirm).toMatchObject({ startsOn: '2026-08-31', months: 1 });
  });

  it('offers the decision model at most 5 members, each as name, home site and year joined only', async () => {
    const { engine, cards } = await ask(TEXT);
    const asked = JSON.stringify(engine.calls);
    // Step 1 chooses with no member in it; step 2 offers the members for Freeze's member field.
    expect(engine.calls).toHaveLength(2);
    expect(JSON.stringify(engine.calls[0])).not.toContain('Sara Lind, ');
    expect(asked).toContain('Sara Lind, ');
    expect(asked).toContain(', joined 2024');
    expect(asked).not.toMatch(/mem_|@example\.se|\+467|1990/);
    expect(field(cards[0], 'member').value).toBe(`mem_${puls.slice(4, 10)}sara`);
  });

  it('sends nobody and asks for more of the name when more than 5 members match', async () => {
    const { engine, cards } = await ask('freeze xerxes');
    expect(JSON.stringify(engine.calls)).not.toContain('Xerxes');
    expect(field(cards[0], 'member')).toMatchObject({
      state: 'skeleton',
      hint: '6 members match, type more of the name',
    });
  });

  it('narrows to one member when a second word matches', async () => {
    const [card] = (await ask('freeze xerxes quuxc')).cards;
    expect(field(card, 'member')).toMatchObject({ state: 'filled', valueLabel: 'Xerxes Quuxc' });
  });

  it('never offers a former member', async () => {
    const { engine, cards } = await ask('freeze zorro formerson 1 month travel');
    expect(JSON.stringify(engine.calls)).not.toContain('Zorro');
    expect(field(cards[0], 'member').state).toBe('skeleton');
  });

  it('never sees another tenant’s member, by name or by a hand-set id', async () => {
    const text = 'freeze zelda wolframsdotter 1 month travel';
    const own = await ask(text, { tenant: nordic });
    expect(field(own.cards[0], 'member')).toMatchObject({ state: 'filled', valueLabel: 'Zelda Wolframsdotter' });

    const other = await ask(text);
    expect(JSON.stringify(other.engine.calls)).not.toContain('Zelda');
    expect(field(other.cards[0], 'member').state).toBe('skeleton');

    const forced = await ask(text, {
      pinned: { 'freeze-subscription': { member: `mem_${nordic.slice(4, 10)}zelda` } },
    });
    expect(field(forced.cards[0], 'member').state).toBe('skeleton');
    expect(forced.cards[0]?.confirm).toBeNull();
  });

  it('returns no card to a role that may do none of the intents, and asks nothing', async () => {
    const { cards, engine } = await ask(TEXT, { role: 'member' });
    expect(cards).toEqual([]);
    expect(engine.calls).toEqual([]);
  });

  it('looks nothing up and asks nothing while the tenant’s intent box is off', async () => {
    const off = (
      connection.sqlite
        .prepare("select tenant_id as id from members where tenant_id not in (?, ?) and name like 'Sara %' limit 1")
        .get(puls, nordic) as { id: string }
    ).id;
    const { available, engine } = await ask('freeze sara 2 months injury', { tenant: off });
    expect(available).toBe(false);
    expect(engine.calls).toEqual([]);
  });

  it('is unavailable, without throwing, when the decision model is', async () => {
    const { available, cards } = await ask(TEXT, { script: { unavailable: ['decide'] } });
    expect(available).toBe(false);
    expect(cards).toEqual([]);
  });

  it('answers as scripted for a given text', async () => {
    const [card] = (
      await ask('freeze sara lind 2 months knee', {
        script: {
          answers: [
            {
              text: 'freeze sara lind 2 months knee',
              decide: { 'freeze-subscription.reason': { Injury: 0.6 }, 'freeze-subscription.reason.mentioned': 0.9 },
            },
          ],
        },
      })
    ).cards;
    expect(field(card, 'reason')).toMatchObject({ state: 'suggested', candidates: [{ value: 'injury' }] });
    expect(card?.confirm).toBeNull();
  });

  it('passes the abort on and reports the ask as replaced, not as an outage', async () => {
    const abort = new AbortController();
    const integrations = createIntegrations({ intentScript: { slowMs: 30_000 } });
    const pending = askIntents(
      scopeFor(puls),
      { text: TEXT, role: 'front_desk', today: PINNED_TODAY, signal: abort.signal },
      integrations,
    );
    abort.abort();
    expect(await pending).toEqual({ aborted: true });
  });
});
