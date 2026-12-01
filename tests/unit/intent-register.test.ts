/**
 * Register a new member from the intent box, and the read step for typed
 * details (Spec BCPLA-85, ticket BCPLA-93): the ask against a seeded database
 * with the deterministic fake engine. No network.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AskInput, askIntents } from '@/app/(tenant)/app/_intent/ask';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import { tenantScope } from '@/db/repositories/scope';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import {
  type AskAnswer,
  type IntentCard,
  appearsAsTyped,
  buildStatedQuestions,
  typedDetailState,
  typedDetailsToRead,
  INTENTS,
} from '@/domain/intents';
import {
  type FakeIntentEngine,
  type FakeIntentScript,
  createFakeIntentEngine,
  createIntegrations,
} from '@/integrations';

let dir: string;
let connection: Connection;
let puls: string;
let solna: string;
let allaGym: string;

const TEXT = 'register new member Erik Holm erik.holm@example.se Solna Alla Gym';
const REGISTER = INTENTS.find((intent) => intent.id === 'register-member');

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-register-'));
  const path = join(dir, 'intent-register.db');
  runMigrations(path);
  connection = openDatabase(path);
  seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-register-test', scale: SCALES.tiny });
  const { sqlite } = connection;
  puls = (sqlite.prepare("select id from tenants where name = 'Puls Träning'").get() as { id: string }).id;
  solna = (sqlite.prepare("select id from sites where tenant_id = ? and name = 'Solna'").get(puls) as { id: string }).id;
  const plan = sqlite
    .prepare("select id, price_minor as priceMinor, currency from plans where tenant_id = ? and name = 'Alla Gym'")
    .get(puls) as { id: string; priceMinor: number; currency: string };
  allaGym = plan.id;
  // The first charge below is worked out by hand from this price.
  expect(plan).toMatchObject({ priceMinor: 54_900, currency: 'SEK' });
});

afterAll(() => {
  connection.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

async function ask(
  text: string,
  over: Partial<AskInput> & { script?: FakeIntentScript } = {},
): Promise<{ cards: readonly IntentCard[]; available: boolean; engine: FakeIntentEngine }> {
  const { script, ...input } = over;
  const integrations = createIntegrations({ intentScript: script });
  const outcome = await askIntents(
    tenantScope(puls, { db: connection.db }),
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

function states(card: IntentCard | undefined) {
  return card?.fields.map((f) => [f.id, f.state, f.valueLabel]);
}

describe('registering a new member from the intent box', () => {
  it('returns the Register a new member card under Members first, to every tenant role', async () => {
    for (const role of ['owner', 'site_manager', 'front_desk'] as const) {
      const [card] = (await ask(TEXT, { role })).cards;
      expect([card?.area, card?.name, card?.kind]).toEqual(['Members', 'Register a new member', 'do']);
    }
  });

  it('fills name and email as typed, the home site and the plan, with the form’s defaults behind More', async () => {
    const [card] = (await ask(TEXT)).cards;
    expect(states(card)).toEqual([
      ['name', 'filled', 'Erik Holm'],
      ['email', 'filled', 'erik.holm@example.se'],
      ['site', 'filled', 'Solna'],
      ['plan', 'filled', 'Alla Gym'],
      ['phone', 'skeleton', null],
      // The registration form prefills the year 32 years before today's: 2026 - 32.
      ['birthYear', 'filled', '1994'],
      ['issueCard', 'filled', 'Yes'],
    ]);
    expect(card?.fields.filter((f) => f.more === true).map((f) => f.id)).toEqual(['phone', 'birthYear', 'issueCard']);
    expect(field(card, 'issueCard').options.map((o) => o.label)).toEqual(['Yes', 'No']);
  });

  it('offers every site and active plan of the tenant as the values of those fields', async () => {
    const [card] = (await ask(TEXT)).cards;
    const sites = connection.sqlite.prepare('select name from sites where tenant_id = ? order by name').all(puls);
    const plans = connection.sqlite
      .prepare('select name from plans where tenant_id = ? and active = 1 order by price_minor')
      .all(puls);
    expect(field(card, 'site').options.map((o) => ({ name: o.label }))).toEqual(sites);
    expect(field(card, 'plan').options.map((o) => ({ name: o.label }))).toEqual(plans);
  });

  it('states the plan, the site, today and the first charge, with what Confirm will send', async () => {
    const [card] = (await ask(TEXT)).cards;
    // 26 August: 6 of 31 days of 549 kr is 106,26 kr.
    expect(card?.consequence?.replace(/\s/g, ' ')).toBe(
      'Erik Holm joins Solna on Alla Gym from 26 aug 2026. Take 106,26 kr now for the 6 remaining days of this period.',
    );
    expect(card?.refusal).toBeNull();
    expect(card?.confirm).toEqual({
      name: 'Erik Holm',
      email: 'erik.holm@example.se',
      phone: '',
      birthYear: 1994,
      siteId: solna,
      planId: allaGym,
      issueCard: true,
    });
  });

  it('reads a typed phone number into the field behind More', async () => {
    const [card] = (await ask(`${TEXT} +46 70 123 45 67`)).cards;
    expect(field(card, 'phone')).toMatchObject({ state: 'filled', value: '+46 70 123 45 67' });
    expect(card?.confirm).toMatchObject({ phone: '+46 70 123 45 67' });
  });

  it('uses what staff set by hand, and does not ask the generative model for it', async () => {
    const { cards, engine } = await ask('register new member Solna Alla Gym', {
      pinned: {
        'register-member': {
          name: 'Erik Holm',
          email: 'erik.holm@example.se',
          phone: '070-123',
          birthYear: '1988',
          issueCard: 'no',
        },
      },
    });
    expect(field(cards[0], 'name')).toMatchObject({ state: 'filled', pinned: true, value: 'Erik Holm' });
    expect(cards[0]?.confirm).toMatchObject({ name: 'Erik Holm', phone: '070-123', birthYear: 1988, issueCard: false });
    expect(engine.calls.map((call) => call.model)).not.toContain('read');
  });

  it('refuses in the registration page’s words, with no Confirm, a name of one letter or an address that is no email', async () => {
    const pinned = (values: Record<string, string>) => ({ pinned: { 'register-member': values } });
    const [short] = (await ask(TEXT, pinned({ name: 'E' }))).cards;
    expect(short).toMatchObject({ refusal: 'A name is required.', consequence: null, confirm: null });
    const [noEmail] = (await ask(TEXT, pinned({ email: 'erik.holm' }))).cards;
    expect(noEmail).toMatchObject({ refusal: 'That does not look like an email address.', confirm: null });
  });

  it('leaves an email somebody already uses to Confirm, where the registration action refuses it', async () => {
    const taken = (connection.sqlite.prepare('select email from members where tenant_id = ? limit 1').get(puls) as { email: string })
      .email;
    const [card] = (await ask(`register new member Erik Holm ${taken} Solna Alla Gym`)).cards;
    expect(card?.refusal).toBeNull();
    expect(card?.confirm).toMatchObject({ email: taken });
  });
});

describe('the read step for typed details', () => {
  it('asks the generative model only when the first card has a typed detail, after the decision model', async () => {
    // With the card already shown both steps are one request (ADR-0011); a new winner is in intent-two-steps.test.ts.
    const register = await ask(TEXT, { shown: ['register-member'] });
    expect(register.engine.calls.map((call) => call.model)).toEqual(['decide', 'read', 'decide']);
    expect(register.engine.calls[1]?.asked).toEqual({
      name: 'the full name of the person who is joining, exactly as written',
      email: 'an email address',
      phone: 'a phone number',
    });
    expect(Object.keys(register.engine.calls[2]?.asked ?? {})).toEqual([
      'register-member.name.stated',
      'register-member.email.stated',
    ]);

    const freeze = await ask('freeze sara lind 2 months injury', { shown: ['freeze-subscription'] });
    expect(freeze.engine.calls.map((call) => call.model)).toEqual(['decide']);
  });

  it('opens the card on the decision model’s answer, before the generative model is asked', async () => {
    const integrations = createIntegrations();
    const engine = integrations.intent as FakeIntentEngine;
    const opened: { answer: AskAnswer; calls: number }[] = [];
    await askIntents(
      tenantScope(puls, { db: connection.db }),
      {
        text: TEXT,
        role: 'front_desk',
        today: PINNED_TODAY,
        shown: ['register-member'],
        onOpen: (answer) => opened.push({ answer, calls: engine.calls.length }),
      },
      integrations,
    );
    expect(opened).toHaveLength(1);
    expect(opened[0]?.calls).toBe(1);
    const first = opened[0]?.answer;
    if (first === undefined || !first.available) throw new Error('expected cards');
    expect(states(first.cards[0])?.slice(0, 4)).toEqual([
      ['name', 'skeleton', null],
      ['email', 'skeleton', null],
      ['site', 'filled', 'Solna'],
      ['plan', 'filled', 'Alla Gym'],
    ]);
  });

  it('does not open early when there is nothing to read', async () => {
    const opened: AskAnswer[] = [];
    await ask('freeze sara lind 2 months injury', {
      shown: ['freeze-subscription'],
      onOpen: (answer) => opened.push(answer),
    });
    expect(opened).toEqual([]);
  });

  it('never fills a value that is not in the text, however sure the check is', async () => {
    const [card] = (
      await ask(TEXT, {
        script: {
          answers: [
            {
              text: TEXT,
              read: { email: 'erik.holm@example.com', name: 'Erik Holm' },
              decide: { 'register-member.email.stated': 0.99 },
            },
          ],
        },
      })
    ).cards;
    expect(field(card, 'email')).toMatchObject({
      state: 'suggested',
      value: null,
      candidates: [{ value: 'erik.holm@example.com' }],
    });
    expect(field(card, 'name').state).toBe('filled');
    expect(card).toMatchObject({ confirm: null, consequence: null });
  });

  it('only suggests a value in the text when the decision model’s check is under 0.85, and drops it under 0.50', async () => {
    const scripted = (stated: number) => ({
      script: { answers: [{ text: TEXT, decide: { 'register-member.email.stated': stated } }] },
    });
    expect(field((await ask(TEXT, scripted(0.84))).cards[0], 'email').state).toBe('suggested');
    expect(field((await ask(TEXT, scripted(0.85))).cards[0], 'email').state).toBe('filled');
    expect(field((await ask(TEXT, scripted(0.49))).cards[0], 'email')).toMatchObject({ state: 'skeleton', candidates: [] });
  });

  it('still opens the card, with the typed details empty, when the generative model is unavailable', async () => {
    const { available, cards, engine } = await ask(TEXT, { script: { unavailable: ['read'] } });
    expect(available).toBe(true);
    expect(states(cards[0])?.slice(0, 4)).toEqual([
      ['name', 'skeleton', null],
      ['email', 'skeleton', null],
      ['site', 'filled', 'Solna'],
      ['plan', 'filled', 'Alla Gym'],
    ]);
    expect(cards[0]?.confirm).toBeNull();
    expect(engine.calls.map((call) => call.model)).toEqual(['decide', 'decide', 'read']);
  });

  it('reports an ask replaced while the generative model reads as replaced, not as an answer', async () => {
    const abort = new AbortController();
    const outcome = await askIntents(
      tenantScope(puls, { db: connection.db }),
      { text: TEXT, role: 'front_desk', today: PINNED_TODAY, signal: abort.signal, onOpen: () => abort.abort() },
      createIntegrations(),
    );
    expect(outcome).toEqual({ aborted: true });
  });
});

describe('the fake generative model', () => {
  const read = async (text: string) => {
    const outcome = await createFakeIntentEngine().read({
      text,
      details: { name: 'a name', email: 'an email address', phone: 'a phone number' },
    });
    if (!outcome.ok) throw new Error('expected values');
    return outcome.values;
  };

  it('copies a name, an email address and a phone number only where the text holds them', async () => {
    expect(await read('register Erik Holm, erik.holm@example.se, 070-123 45 67.')).toEqual({
      name: 'Erik Holm',
      email: 'erik.holm@example.se',
      phone: '070-123 45 67',
    });
    expect(await read('register a new member at solna on alla gym 12')).toEqual({ name: null, email: null, phone: null });
  });

  it('reads back exactly what the text holds', async () => {
    const text = 'new member Åsa Öberg-Lind ASA@Example.SE Täby Ungdom';
    const values = await read(text);
    expect(values).toMatchObject({ name: 'Åsa Öberg-Lind', email: 'ASA@Example.SE' });
    for (const value of Object.values(values)) {
      if (value !== null) expect(appearsAsTyped(text, value)).toBe(true);
    }
  });
});

describe('a typed detail', () => {
  it('is filled only at 0.85 with the value in the text as typed, a suggestion from 0.50, and nothing below', () => {
    expect(typedDetailState(0.85, true)).toBe('filled');
    expect(typedDetailState(0.99, false)).toBe('suggested');
    expect(typedDetailState(0.84, true)).toBe('suggested');
    expect(typedDetailState(0.5, false)).toBe('suggested');
    expect(typedDetailState(0.49, true)).toBe('skeleton');
  });

  it('appears as typed only with the same characters and case, and not inside a longer word or address', () => {
    const text = 'register Erik Holm erik.holm@example.se';
    expect(appearsAsTyped(text, 'Erik Holm')).toBe(true);
    expect(appearsAsTyped(text, 'erik.holm@example.se')).toBe(true);
    expect(appearsAsTyped(text, 'erik holm')).toBe(false);
    expect(appearsAsTyped(text, 'Erik Hol')).toBe(false);
    expect(appearsAsTyped(text, 'holm@example.se')).toBe(false);
    expect(appearsAsTyped(text, 'erik.holm@example.com')).toBe(false);
    expect(appearsAsTyped(text, '')).toBe(false);
  });

  it('is asked of the generative model per detail, and checked with one question per value read', () => {
    if (REGISTER === undefined) throw new Error('no Register a new member intent');
    expect(Object.keys(typedDetailsToRead(REGISTER))).toEqual(['name', 'email', 'phone']);
    expect(Object.keys(typedDetailsToRead(REGISTER, { name: 'Erik Holm', email: ' ' }))).toEqual(['email', 'phone']);
    expect(typedDetailsToRead(INTENTS[0])).toEqual({});
    expect(buildStatedQuestions(REGISTER, { name: 'Erik Holm', email: null, phone: '' })).toEqual({
      'register-member.name.stated': { type: 'yes_no', instructions: 'Does the text state this name: "Erik Holm"?' },
    });
  });
});
