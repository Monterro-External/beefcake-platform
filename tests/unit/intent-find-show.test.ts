/**
 * The two know intents of Spec BCPLA-85 (BCPLA-91): Find a member and Show a
 * member's subscription. Through the ask and the lookup, against a seeded
 * database and the deterministic fake engine. No network.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AskInput, askIntents } from '@/app/(tenant)/app/_intent/ask';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import { lookUpMembers } from '@/db/repositories/members';
import { tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import { type IntentCard, MAX_ANSWER_ROWS, intentsFor, listAnswer } from '@/domain/intents';
import { type FakeIntentScript, createIntegrations } from '@/integrations';

let dir: string;
let connection: Connection;
let puls: string;
let nordic: string;

const NOW = '2026-08-26T08:00:00.000Z';
const FIND = 'Find a member';
const SHOW = "Show a member's subscription";

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-find-show-'));
  const path = join(dir, 'intent-find-show.db');
  runMigrations(path);
  connection = openDatabase(path);
  seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-find-show-test', scale: SCALES.tiny });
  puls = tenantId('Puls Träning');
  nordic = tenantId('Nordic Fitness Group');

  // Names the seed cannot draw, so each test knows exactly who matches.
  addMember(puls, 'sara', 'Sara Lind', { phone: '+46701112233', cardId: 'card_sara0001', bindingUntil: '2027-03-31' });
  addMember(puls, 'saraq', 'Sara Lindqvist');
  addMember(puls, 'nocard', 'Vendela Kortlös', { cardId: null });
  addMember(puls, 'former', 'Zorro Formerson', { status: 'former', phone: '+46709998877', cardId: 'card_zorro001' });
  for (let n = 1; n <= 12; n += 1) addMember(puls, `xan${n}`, `Xanthippe Quux${String(n).padStart(2, '0')}`);
  addMember(nordic, 'zelda', 'Zelda Wolframsdotter', { phone: '+4791112233', cardId: 'card_zelda001' });
  for (const tenant of [puls, nordic]) tenantsRepo.setSetting(scopeFor(tenant), 'flag_intent_box', 'true', NOW);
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

function memberId(tenant: string, key: string): string {
  return `mem_${tenant.slice(4, 10)}${key}`;
}

function addMember(
  tenant: string,
  key: string,
  name: string,
  over: { status?: string; phone?: string; cardId?: string | null; bindingUntil?: string } = {},
): void {
  const { sqlite } = connection;
  const site = sqlite.prepare('select id from sites where tenant_id = ? order by id limit 1').get(tenant) as { id: string };
  const plan = sqlite.prepare('select id from plans where tenant_id = ? order by id limit 1').get(tenant) as { id: string };
  const id = `${tenant.slice(4, 10)}${key}`;
  sqlite
    .prepare(
      `insert into members (id, tenant_id, home_site_id, name, email, phone, status, card_id, birth_year, joined_on, created_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, 1990, '2024-03-01', ?)`,
    )
    .run(
      `mem_${id}`,
      tenant,
      site.id,
      name,
      `${key}@example.se`,
      over.phone ?? '+46700000000',
      over.status ?? 'active',
      over.cardId === undefined ? `card_${id}` : over.cardId,
      NOW,
    );
  sqlite
    .prepare(
      `insert into subscriptions (id, tenant_id, member_id, plan_id, status, started_on, binding_until, created_at)
       values (?, ?, ?, ?, 'active', '2024-03-01', ?, ?)`,
    )
    .run(`sub_${id}`, tenant, `mem_${id}`, plan.id, over.bindingUntil ?? null, NOW);
}

async function ask(
  text: string,
  over: Partial<AskInput> & { tenant?: string; script?: FakeIntentScript } = {},
): Promise<readonly IntentCard[]> {
  const { tenant = puls, script, ...input } = over;
  const outcome = await askIntents(
    scopeFor(tenant),
    { text, role: 'front_desk', today: PINNED_TODAY, ...input },
    createIntegrations({ intentScript: script }),
  );
  if ('aborted' in outcome || !outcome.available) throw new Error('the ask gave no answer');
  return outcome.cards;
}

function names(text: string, tenant: string = puls): string[] {
  return lookUpMembers(scopeFor(tenant), text).candidates.map((candidate) => candidate.name);
}

function rows(card: IntentCard | undefined) {
  if (card?.answer?.kind !== 'list') throw new Error('the card has no list answer');
  return card.answer.rows;
}

describe('the lookup, by a word that is not a name', () => {
  it('finds the member whose email is typed', () => {
    expect(names('find sara@example.se')).toEqual(['Sara Lind']);
  });

  it('finds the member whose email is typed in another case', () => {
    expect(names('Sara@Example.SE')).toEqual(['Sara Lind']);
  });

  it('finds the member whose phone number is typed', () => {
    expect(names('find +46701112233')).toEqual(['Sara Lind']);
  });

  it('finds the member whose card id is typed', () => {
    expect(names('who has card_sara0001')).toEqual(['Sara Lind']);
  });

  it('matches an email, a phone number and a card id exactly, never by their start', () => {
    expect(lookUpMembers(scopeFor(puls), 'ara@example.se').total).toBe(0);
    expect(lookUpMembers(scopeFor(puls), '+4670111223').total).toBe(0);
    expect(lookUpMembers(scopeFor(puls), 'card_sara000').total).toBe(0);
  });

  it('does not read the words of an email as names', () => {
    // "sara" alone would also find Sara Lindqvist.
    expect(lookUpMembers(scopeFor(puls), 'sara@example.se').total).toBe(1);
  });

  it('leaves a former member out, whichever way they are typed', () => {
    for (const text of ['former@example.se', '+46709998877', 'card_zorro001']) {
      expect(lookUpMembers(scopeFor(puls), text).total).toBe(0);
    }
  });

  it('never finds another tenant’s member by email, phone or card id', () => {
    for (const text of ['zelda@example.se', '+4791112233', 'card_zelda001']) {
      expect(lookUpMembers(scopeFor(puls), text).total).toBe(0);
      expect(names(text, nordic)).toEqual(['Zelda Wolframsdotter']);
    }
  });

  it('says which typed words point at members, which is what Find a member searches for', () => {
    expect(lookUpMembers(scopeFor(puls), 'find sara lind').search).toBe('sara lind');
    expect(lookUpMembers(scopeFor(puls), 'find xanthippe').search).toBe('xanthippe');
    expect(lookUpMembers(scopeFor(puls), 'please find SARA@example.se').search).toBe('sara@example.se');
    expect(lookUpMembers(scopeFor(puls), 'find qqqq').search).toBe('');
  });
});

describe('Find a member', () => {
  it('opens for "find" and a name without a script: the fake reads an intent’s name as on-topic', async () => {
    const cards = await ask('find sara lind');
    expect(cards.map((card) => card.name)).toEqual([FIND]);
  });

  it('opens no card for text about something else', async () => {
    expect(await ask('order pizza for the office')).toEqual([]);
    expect(await ask('sara lind')).toEqual([]);
  });

  it('is a know card under Members, with nothing to confirm', async () => {
    const [card] = await ask('find sara lind');
    expect([card?.area, card?.name, card?.kind]).toEqual(['Members', FIND, 'know']);
    expect(card?.confirm).toBeNull();
    expect(card?.consequence).toBeNull();
    expect(card?.refusal).toBeNull();
  });

  it('lists the members the Members list finds for the typed name, each with a link to their page', async () => {
    const [card] = await ask('find sara lind');
    expect(rows(card).map((row) => [row.label, row.href])).toEqual([
      ['Sara Lind', `/app/members/${memberId(puls, 'sara')}`],
      ['Sara Lindqvist', `/app/members/${memberId(puls, 'saraq')}`],
    ]);
    expect(card?.answer).toMatchObject({ summary: '2 members match "sara lind".' });
  });

  it('links to the Members list with the same search', async () => {
    const [card] = await ask('find sara lind');
    expect(card?.answer?.links).toEqual([{ label: 'Show all in Members', href: '/app/members?q=sara+lind' }]);
  });

  it('lists the first 10 and states the total when more members match', async () => {
    const [card] = await ask('find xanthippe');
    expect(rows(card).map((row) => row.label)).toEqual(
      Array.from({ length: 10 }, (_, index) => `Xanthippe Quux${String(index + 1).padStart(2, '0')}`),
    );
    expect(card?.answer).toMatchObject({ summary: '12 members match "xanthippe". The first 10:' });
  });

  it.each([
    ['email', 'find sara@example.se'],
    ['phone number', 'find +46701112233'],
    ['card id', 'find card_sara0001'],
  ])('finds a member by %s', async (_what, text) => {
    // The fake ranks by shared words, and an address shares "example" with another intent: pick by name.
    const card = (await ask(text)).find((c) => c.name === FIND);
    expect(rows(card).map((row) => row.label)).toEqual(['Sara Lind']);
  });

  it('says so when no member matches, and lists nobody', async () => {
    const [card] = await ask('find qqqq');
    expect(card?.name).toBe(FIND);
    expect(rows(card)).toEqual([]);
  });

  it('never lists another tenant’s member', async () => {
    const [card] = await ask('find zelda');
    expect(rows(card)).toEqual([]);
  });
});

describe("Show a member's subscription", () => {
  const TEXT = "show sara lind's subscription";

  it('is the first card for a text about showing a subscription', async () => {
    const cards = await ask(TEXT);
    expect(cards.map((card) => [card.area, card.name, card.kind])).toEqual([['Members', SHOW, 'know']]);
    expect(cards[0]?.fields.map((field) => [field.id, field.state, field.valueLabel])).toEqual([
      ['member', 'filled', 'Sara Lind'],
    ]);
  });

  it('gives the plan, price, binding date, access card and status the member page reads', async () => {
    const [card] = await ask(TEXT);
    const plan = connection.sqlite
      .prepare('select name, price_minor as priceMinor, currency from plans where tenant_id = ? order by id limit 1')
      .get(puls) as { name: string; priceMinor: number; currency: string };
    expect(plan.currency).toBe('SEK');
    if (card?.answer?.kind !== 'figures') throw new Error('the card has no figures');
    const figures = Object.fromEntries(card.answer.figures.map((figure) => [figure.label, figure.value]));
    expect(Object.keys(figures)).toEqual(['Plan', 'Price', 'Binding until', 'Card', 'Status']);
    expect(figures.Plan).toBe(plan.name);
    // sv-SE: 399,00 kr.
    expect(figures.Price?.replace(/\s/g, ' ')).toBe(`${(plan.priceMinor / 100).toFixed(2).replace('.', ',')} kr / month`);
    expect(figures['Binding until']).toBe('31 mar 2027');
    expect(figures.Card).toBe('card_sara0001');
    expect(figures.Status).toBe('Active');
  });

  it('links to the member’s page, and has nothing to confirm', async () => {
    const [card] = await ask(TEXT);
    expect(card?.answer?.links).toEqual([{ label: 'Open member', href: `/app/members/${memberId(puls, 'sara')}` }]);
    expect(card?.confirm).toBeNull();
  });

  it('says no binding and no card as the member page does', async () => {
    const [card] = await ask('show vendela kortlös subscription');
    if (card?.answer?.kind !== 'figures') throw new Error('the card has no figures');
    const figures = Object.fromEntries(card.answer.figures.map((figure) => [figure.label, figure.value]));
    expect(figures['Binding until']).toBe('No binding');
    expect(figures.Card).toBe('No card issued');
  });

  it('has no answer until the member is known', async () => {
    const [card] = await ask('show the subscription');
    expect(card?.name).toBe(SHOW);
    expect(card?.answer).toBeNull();
  });
});

describe('the know intents', () => {
  it.each(['owner', 'site_manager', 'front_desk'])('are offered to the %s', (role) => {
    const offered = intentsFor(role).map((intent) => intent.name);
    expect(offered).toContain(FIND);
    expect(offered).toContain(SHOW);
  });

  it('no answer list is longer than 10 rows', () => {
    const many = Array.from({ length: 25 }, (_, index) => ({ label: `Member ${index}`, detail: null, href: null }));
    const answer = listAnswer('25 members match.', many, []);
    expect(MAX_ANSWER_ROWS).toBe(10);
    expect(answer.kind === 'list' && answer.rows).toHaveLength(10);
  });
});
