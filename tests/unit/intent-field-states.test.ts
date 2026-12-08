/**
 * Field states of an intent card (BCPLA-89, Spec BCPLA-85 AC5 and AC16): the
 * thresholds, what the lookup offers, what staff are shown to choose from, and
 * that a value set by hand stays. The pure rules, then the ask against a seeded
 * database with the deterministic fake engine, then the markup of the controls.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AskInput, askIntents } from '@/app/(tenant)/app/_intent/ask';
import { FieldStateFrame } from '@/app/(tenant)/app/_intent/field-states';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import { tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import { type CardField, type IntentCard, fieldState, lookupIdentifiers, lookupWords } from '@/domain/intents';
import { type FakeIntentEngine, type FakeIntentScript, createIntegrations } from '@/integrations';

describe('the field-state thresholds', () => {
  it('a field the text mentions with less than 0.50 stays a skeleton, and from 0.50 it is read', () => {
    expect(fieldState(0.49, { Injury: 0.99, Travel: 0.01 })).toEqual({ state: 'skeleton' });
    expect(fieldState(0.5, { Injury: 0.99, Travel: 0.01 })).toEqual({ state: 'filled', value: 'Injury' });
  });

  it('a value is filled from 0.85 and only suggested just below it', () => {
    expect(fieldState(0.9, { Injury: 0.85, Travel: 0.15 })).toEqual({ state: 'filled', value: 'Injury' });
    expect(fieldState(0.9, { Injury: 0.84, Travel: 0.16 })).toEqual({ state: 'suggested', value: 'Injury' });
  });

  it('a value is suggested from 0.50 and competes with the others just below it', () => {
    expect(fieldState(0.9, { Injury: 0.5, Travel: 0.3, Work: 0.2 })).toEqual({ state: 'suggested', value: 'Injury' });
    expect(fieldState(0.9, { Injury: 0.49, Travel: 0.31, Work: 0.2 })).toEqual({
      state: 'candidates',
      values: ['Injury', 'Travel', 'Work'],
    });
  });

  it('two values that are equally likely compete, they are not a suggestion', () => {
    expect(fieldState(0.9, { 'Anna Berg': 0.5, 'Anna Holm': 0.5 })).toEqual({
      state: 'candidates',
      values: ['Anna Berg', 'Anna Holm'],
    });
  });

  it('at most 3 values compete, the most probable ones', () => {
    expect(fieldState(0.9, { a: 0.1, b: 0.3, c: 0.2, d: 0.25, e: 0.15 })).toEqual({
      state: 'candidates',
      values: ['b', 'd', 'c'],
    });
  });
});

describe('the words a member is looked up by', () => {
  it('take an email address, a phone number and a card id whole, not as name words', () => {
    const text = 'freeze Anna.Berg@example.se, +46701112233 card_00000A4 2 months';
    expect(lookupIdentifiers(text)).toEqual({
      emails: ['anna.berg@example.se'],
      phones: ['+46701112233'],
      cardIds: ['card_00000a4'],
    });
    expect(lookupWords(text)).toEqual([['freeze'], ['months', 'month']]);
  });

  it('do not read a length or a year as a phone number', () => {
    expect(lookupIdentifiers('freeze anna 2 months from 2026')).toEqual({ emails: [], phones: [], cardIds: [] });
  });
});

// ---------------------------------------------------------------------------
// The ask
// ---------------------------------------------------------------------------

let dir: string;
let connection: Connection;
let puls: string;
let nordic: string;

const NOW = '2026-08-26T08:00:00.000Z';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-field-states-'));
  const path = join(dir, 'intent-field-states.db');
  runMigrations(path);
  connection = openDatabase(path);
  seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-field-states-test', scale: SCALES.tiny });
  puls = tenantId('Puls Träning');
  nordic = tenantId('Nordic Fitness Group');

  // Names the seed cannot draw, so each test knows exactly who matches.
  addMember(puls, 'wberg', 'Wilhelmina Berg', { email: 'w.berg@example.se', phone: '+46711111111', cardId: 'card_unitwberg' });
  addMember(puls, 'wholm', 'Wilhelmina Holm', { email: 'w.holm@example.se', phone: '+46722222222', cardId: 'card_unitwholm' });
  addMember(puls, 'gone', 'Wilhelmina Gone', { email: 'w.gone@example.se', phone: '+46733333333', status: 'former' });
  for (const letter of ['a', 'b', 'c', 'd']) addMember(puls, `yq${letter}`, `Ysolde Quart${letter}`);
  for (const letter of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) addMember(puls, `xq${letter}`, `Xerxes Quux${letter}`);
  addMember(nordic, 'zelda', 'Zelda Wolframsdotter', { email: 'zelda@example.se', phone: '+46744444444' });
});

afterAll(() => {
  connection.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

function tenantId(name: string): string {
  return (connection.sqlite.prepare('select id from tenants where name = ?').get(name) as { id: string }).id;
}

function memberId(tenant: string, key: string): string {
  return `mem_${tenant.slice(4, 10)}${key}`;
}

function addMember(
  tenant: string,
  key: string,
  name: string,
  over: { status?: string; email?: string; phone?: string; cardId?: string } = {},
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
      over.email ?? `${key}@example.se`,
      over.phone ?? '+46700000000',
      over.status ?? 'active',
      over.cardId ?? null,
      NOW,
    );
  sqlite
    .prepare(
      `insert into subscriptions (id, tenant_id, member_id, plan_id, status, started_on, binding_until, created_at)
       values (?, ?, ?, ?, 'active', '2024-03-01', null, ?)`,
    )
    .run(`sub_${id}`, tenant, `mem_${id}`, plan.id, NOW);
}

async function ask(
  text: string,
  over: Partial<AskInput> & { script?: FakeIntentScript } = {},
): Promise<{ card: IntentCard; engine: FakeIntentEngine }> {
  const { script, ...input } = over;
  const integrations = createIntegrations({ intentScript: script });
  const scope = tenantScope(puls, { db: connection.db });
  if (!tenantsRepo.getSettings(scope).flags.intent_box) tenantsRepo.setSetting(scope, 'flag_intent_box', 'true', NOW);
  const outcome = await askIntents(scope, { text, role: 'front_desk', today: PINNED_TODAY, ...input }, integrations);
  if ('aborted' in outcome || !outcome.available) throw new Error('the ask gave no answer');
  const [card] = outcome.cards;
  if (card === undefined) throw new Error(`no intent card for "${text}"`);
  return { card, engine: integrations.intent as FakeIntentEngine };
}

function field(card: IntentCard, id: string): CardField {
  const found = card.fields.find((f) => f.id === id);
  if (found === undefined) throw new Error(`no field ${id}`);
  return found;
}

/** The members the decision model was offered, by the names in its option labels: in step 2, Freeze's fields. */
function offered(engine: FakeIntentEngine): string[] {
  const asked = engine.calls.map((call) => call.asked as Record<string, { options?: Record<string, string> }>);
  const question = asked.find((questions) => 'freeze-subscription.member' in questions)?.['freeze-subscription.member'];
  return Object.keys(question?.options ?? {}).map((label) => label.split(',')[0] as string);
}

describe('candidates', () => {
  it('two members with the same first name come back as two values to choose from, and Confirm waits', async () => {
    const { card } = await ask('freeze wilhelmina 2 months injury');
    const member = field(card, 'member');
    expect(member.state).toBe('candidates');
    expect(member.value).toBeNull();
    expect(member.candidates.map((c) => c.label)).toEqual(['Wilhelmina Berg', 'Wilhelmina Holm']);
    expect(card.confirm).toBeNull();
    expect(card.consequence).toBeNull();
  });

  it('a candidate carries the member id to pick it by, the name, and the home site and year joined, nothing else', async () => {
    const { card, engine } = await ask('freeze wilhelmina 2 months injury');
    const [first] = field(card, 'member').candidates;
    expect(Object.keys(first ?? {}).sort()).toEqual(['detail', 'label', 'value']);
    expect(first).toMatchObject({ value: memberId(puls, 'wberg'), label: 'Wilhelmina Berg' });
    expect(first?.detail).toMatch(/^.+, joined 2024$/);
    expect(JSON.stringify(engine.calls)).not.toMatch(/mem_|@example\.se|\+467|card_|1990/);
  });

  it('are at most 3 when more members compete', async () => {
    const { card, engine } = await ask('freeze ysolde');
    expect(offered(engine)).toHaveLength(4);
    expect(field(card, 'member').state).toBe('candidates');
    expect(field(card, 'member').candidates).toHaveLength(3);
  });

  it('choosing one fills the field and lets Confirm through', async () => {
    const { card } = await ask('freeze wilhelmina 2 months injury', {
      pinned: { 'freeze-subscription': { member: memberId(puls, 'wholm') } },
    });
    expect(field(card, 'member')).toMatchObject({ state: 'filled', pinned: true, valueLabel: 'Wilhelmina Holm' });
    expect(card.confirm).not.toBeNull();
  });
});

describe('a suggested value', () => {
  const text = 'freeze wilhelmina holm 2 months knee';
  const script: FakeIntentScript = {
    answers: [
      {
        text,
        decide: { 'freeze-subscription.reason': { Injury: 0.6 }, 'freeze-subscription.reason.mentioned': 0.9 },
      },
    ],
  };

  it('waits to be accepted: Confirm is only as sure as the least sure field', async () => {
    const { card } = await ask(text, { script });
    expect(field(card, 'reason')).toMatchObject({ state: 'suggested', value: null });
    expect(field(card, 'reason').candidates).toEqual([{ value: 'injury', label: 'Injury', detail: null }]);
    expect(field(card, 'member').state).toBe('filled');
    expect(field(card, 'months').state).toBe('filled');
    expect(card.confirm).toBeNull();
  });

  it('is filled once staff accept it', async () => {
    const { card } = await ask(text, { script, pinned: { 'freeze-subscription': { reason: 'injury' } } });
    expect(field(card, 'reason')).toMatchObject({ state: 'filled', value: 'injury', pinned: true });
    expect(card.confirm).toMatchObject({ reason: 'injury', months: 2 });
  });
});

describe('a pinned value', () => {
  it('stays when more text is typed and the later answer names somebody else', async () => {
    const { card } = await ask('freeze wilhelmina berg 2 months', {
      pinned: { 'freeze-subscription': { member: memberId(puls, 'wholm') } },
    });
    expect(field(card, 'member')).toMatchObject({ state: 'filled', pinned: true, valueLabel: 'Wilhelmina Holm' });
  });

  it('stays when the later answer disagrees about a choice', async () => {
    const { card } = await ask('freeze wilhelmina berg 2 months injury', {
      pinned: { 'freeze-subscription': { reason: 'travel' } },
    });
    expect(field(card, 'reason')).toMatchObject({ state: 'filled', pinned: true, value: 'travel' });
  });
});

describe('the lookup', () => {
  it('sends nobody when more than 5 members match, and says how many', async () => {
    const { card, engine } = await ask('freeze xerxes');
    expect(offered(engine)).toEqual([]);
    expect(field(card, 'member')).toMatchObject({
      state: 'skeleton',
      candidates: [],
      hint: '7 members match, type more of the name',
    });
  });

  it('tries a trailing s without it', async () => {
    const { engine } = await ask('freeze wilhelminas subscription');
    expect(offered(engine)).toEqual(['Wilhelmina Berg', 'Wilhelmina Holm']);
  });

  it('narrows on two matching words', async () => {
    const { engine } = await ask('freeze wilhelmina holm');
    expect(offered(engine)).toEqual(['Wilhelmina Holm']);
  });

  it('matches an email address exactly, whatever its case', async () => {
    expect(offered((await ask('freeze W.Holm@example.se 2 months')).engine)).toEqual(['Wilhelmina Holm']);
    expect(offered((await ask('freeze holm@example.se 2 months')).engine)).toEqual([]);
  });

  it('matches a phone number exactly', async () => {
    expect(offered((await ask('freeze +46711111111')).engine)).toEqual(['Wilhelmina Berg']);
    expect(offered((await ask('freeze +4671111111')).engine)).toEqual([]);
  });

  it('matches a card id exactly', async () => {
    expect(offered((await ask('freeze card_unitwholm')).engine)).toEqual(['Wilhelmina Holm']);
    expect(offered((await ask('freeze card_unitw')).engine)).toEqual([]);
  });

  it('lets an exact match win over a name that is typed with it', async () => {
    expect(offered((await ask('freeze wilhelmina +46722222222')).engine)).toEqual(['Wilhelmina Holm']);
  });

  it('leaves former members out, by name, email and phone', async () => {
    expect(offered((await ask('freeze wilhelmina gone')).engine)).not.toContain('Wilhelmina Gone');
    expect(offered((await ask('freeze w.gone@example.se')).engine)).toEqual([]);
    expect(offered((await ask('freeze +46733333333')).engine)).toEqual([]);
  });

  it('never finds another tenant’s member by email or phone', async () => {
    expect(offered((await ask('freeze zelda@example.se')).engine)).toEqual([]);
    expect(offered((await ask('freeze +46744444444')).engine)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The controls
// ---------------------------------------------------------------------------

function cardField(over: Partial<CardField>): CardField {
  return {
    id: 'member',
    label: 'Member',
    kind: 'member',
    required: true,
    state: 'skeleton',
    value: null,
    valueLabel: null,
    detail: null,
    pinned: false,
    candidates: [],
    options: [],
    hint: null,
    min: null,
    max: null,
    unit: null,
    ...over,
  };
}

function frame(field: CardField, disabled = false): string {
  return renderToStaticMarkup(
    createElement(FieldStateFrame, { field, disabled, onPick: () => undefined }, createElement('i', null, 'control')),
  );
}

const BERG = { value: 'mem_berg', label: 'Anna Berg', detail: 'Solna, joined 2024' };
const HOLM = { value: 'mem_holm', label: 'Anna Holm', detail: 'Kista, joined 2021' };

describe('how a field state is drawn', () => {
  it('candidates are one chip each, with what tells namesakes apart', () => {
    const html = frame(cardField({ state: 'candidates', candidates: [BERG, HOLM] }));
    expect(html.match(/<button /g)).toHaveLength(2);
    expect(html).toContain('aria-pressed="false"');
    expect(html).toMatch(/Anna Berg.*Solna, joined 2024.*Anna Holm.*Kista, joined 2021/);
    expect(html).toContain('<i>control</i>');
    expect(html).not.toContain('Accept');
  });

  it('a suggestion sits on a tint with Accept, naming what is accepted', () => {
    const html = frame(
      cardField({ id: 'reason', label: 'Reason', kind: 'choice', state: 'suggested', candidates: [{ value: 'injury', label: 'Injury', detail: null }] }),
    );
    expect(html).toContain('bg-accent-soft');
    expect(html).toContain('aria-label="Accept Injury"');
    expect(html).toContain('>Accept</button>');
    expect(html).toContain('<i>control</i>');
  });

  it('a filled field and a skeleton are the control alone', () => {
    expect(frame(cardField({ state: 'filled', value: 'mem_berg', valueLabel: 'Anna Berg' }))).toBe('<i>control</i>');
    expect(frame(cardField({ state: 'skeleton' }))).toBe('<i>control</i>');
  });

  it('chips and Accept take no input once the card is confirmed', () => {
    expect(frame(cardField({ state: 'candidates', candidates: [BERG, HOLM] }), true).match(/disabled=""/g)).toHaveLength(2);
    expect(frame(cardField({ state: 'suggested', candidates: [BERG] }), true)).toContain('disabled=""');
  });
});
