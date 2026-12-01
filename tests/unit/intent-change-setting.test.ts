/**
 * Change a setting from the intent box (BCPLA-92): the intent's description,
 * a number read from the text as typed, the role filter, and the ask against a
 * seeded database with the deterministic fake engine. No network.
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
import { plainDate } from '@/domain/dates';
import {
  type DecisionAnswers,
  type FieldContext,
  type IntentCard,
  type IntentId,
  INTENTS,
  INTENT_QUESTION,
  buildFields,
  buildQuestions,
  fieldQuestion,
  intentsFor,
  mentionedQuestion,
  numbersTyped,
} from '@/domain/intents';
import { type FakeIntentEngine, createIntegrations } from '@/integrations';

/** An intent by id, not by its place in the catalogue: siblings add intents around it. */
function intent<Id extends IntentId>(id: Id): Extract<(typeof INTENTS)[number], { id: Id }> {
  const found = INTENTS.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`${id} is not in the intent catalogue`);
  return found as Extract<(typeof INTENTS)[number], { id: Id }>;
}

const CHANGE = intent('change-setting');

describe('the Change a setting intent', () => {
  it('is a change under Settings', () => {
    expect(CHANGE).toMatchObject({ name: 'Change a setting', area: 'Settings', kind: 'change' });
  });

  it('asks which setting, among the six numeric settings, and its new value', () => {
    const [setting, value] = CHANGE.fields;
    expect(setting).toMatchObject({ id: 'setting', kind: 'choice', required: true });
    expect(setting.options.map((option) => [option.value, option.label])).toEqual([
      ['retry_attempts', 'Retry attempts'],
      ['retry_interval_days', 'Days between retries'],
      ['notice_period_days', 'Notice period'],
      ['access_grace_hours', 'Access grace'],
      ['max_freeze_months', 'Longest single freeze'],
      ['max_freeze_months_per_year', 'Frozen months allowed per year'],
    ]);
    expect(value).toMatchObject({ id: 'value', kind: 'number', required: true });
  });
});

describe('the roles Change a setting is offered to', () => {
  it('are the owner only', () => {
    expect(intentsFor('owner').map((intent) => intent.id)).toContain('change-setting');
    for (const role of ['site_manager', 'front_desk', 'member', 'beefcake_admin']) {
      expect(intentsFor(role).map((intent) => intent.id)).not.toContain('change-setting');
    }
  });
});

describe('the questions when a role may not do every intent', () => {
  const questions = buildQuestions(intentsFor('front_desk'), [], INTENTS);

  it('still let the model choose among the whole catalogue, so the task is read as what it is', () => {
    const intent = questions[INTENT_QUESTION];
    expect(intent?.type === 'choice' ? Object.keys(intent.options) : []).toEqual([
      'Freeze a subscription',
      'Change a setting',
      'Register a new member',
      'Find a member',
      "Show a member's subscription",
      'End a freeze',
    ]);
  });

  it('ask nothing about the fields of an intent the role may not do', () => {
    expect(Object.keys(questions).filter((name) => name.startsWith('change-setting.'))).toEqual([]);
  });
});

describe('a number read from the text as typed', () => {
  function context(text: string, over: Partial<FieldContext> = {}): FieldContext {
    return { today: plainDate(2026, 8, 26), text, candidates: [], tooManyMembers: null, pinned: {}, pinnedMembers: [], ...over };
  }

  function answers(mentioned: number): DecisionAnswers {
    return { [mentionedQuestion(CHANGE.id, 'value')]: { type: 'yes_no', probability: mentioned } };
  }

  function value(text: string, mentioned: number, over: Partial<FieldContext> = {}) {
    const field = buildFields(CHANGE, answers(mentioned), context(text, over)).find((f) => f.id === 'value');
    if (field === undefined) throw new Error('no value field');
    return field;
  }

  it('is the whole numbers standing on their own in the text', () => {
    expect(numbersTyped('notice period 60 days')).toEqual([60]);
    expect(numbersTyped('retry 4 times, every 5.')).toEqual([4, 5]);
    expect(numbersTyped('sara2 from 2026-09-01 at 1.5 or 1,5')).toEqual([]);
  });

  it('is asked of the model only as "did the text give it", never as a list of every number', () => {
    const questions = buildQuestions([CHANGE], []);
    expect(questions[mentionedQuestion(CHANGE.id, 'value')]?.type).toBe('yes_no');
    expect(questions[fieldQuestion(CHANGE.id, 'value')]).toBeUndefined();
  });

  it('is filled when the model is sure the text gives it and the text has one number', () => {
    expect(value('notice period 60 days', 0.9)).toMatchObject({ state: 'filled', value: '60', pinned: false });
  });

  it('is filled even outside the setting’s range, so the preview can refuse it', () => {
    expect(value('notice period 400 days', 0.9)).toMatchObject({ state: 'filled', value: '400' });
  });

  it('is only suggested when the model is fairly sure', () => {
    expect(value('notice period 60 days', 0.6)).toMatchObject({ state: 'suggested', value: null });
    expect(value('notice period 60 days', 0.6).candidates.map((c) => c.value)).toEqual(['60']);
  });

  it('is a skeleton when the model says the text gives no value, or the text has no number', () => {
    expect(value('notice period 60 days', 0.2).state).toBe('skeleton');
    expect(value('notice period sixty days', 0.95).state).toBe('skeleton');
  });

  it('offers the numbers as candidates when the text has several', () => {
    const field = value('retry 4 times every 5 days', 0.95);
    expect(field.state).toBe('candidates');
    expect(field.candidates.map((c) => c.value)).toEqual(['4', '5']);
  });

  it('keeps a value set by hand', () => {
    expect(value('notice period 60 days', 0.95, { pinned: { value: '45' } })).toMatchObject({
      state: 'filled',
      value: '45',
      pinned: true,
    });
  });
});

describe('the ask for Change a setting', () => {
  let dir: string;
  let connection: Connection;
  let puls: string;
  let nordic: string;
  const NOW = '2026-08-26T08:00:00.000Z';

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-setting-'));
    const path = join(dir, 'intent-setting.db');
    runMigrations(path);
    connection = openDatabase(path);
    seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-setting-test', scale: SCALES.tiny });
    puls = tenantId('Puls Träning');
    nordic = tenantId('Nordic Fitness Group');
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

  /** Counted here in SQL, not through the repository the preview uses. */
  function activeMembers(tenant: string): number {
    const row = connection.sqlite
      .prepare("select count(*) as n from members where tenant_id = ? and status = 'active'")
      .get(tenant) as { n: number };
    return row.n;
  }

  async function ask(
    text: string,
    over: Partial<AskInput> & { tenant?: string } = {},
  ): Promise<{ cards: readonly IntentCard[]; engine: FakeIntentEngine }> {
    const { tenant = puls, ...input } = over;
    const integrations = createIntegrations();
    const outcome = await askIntents(scopeFor(tenant), { text, role: 'owner', today: PINNED_TODAY, ...input }, integrations);
    if ('aborted' in outcome || !outcome.available) throw new Error('the ask gave no answer');
    return { cards: outcome.cards, engine: integrations.intent as FakeIntentEngine };
  }

  it('returns the Change a setting card under Settings to the owner', async () => {
    const { cards } = await ask('notice period 60 days');
    expect(cards.map((card) => [card.area, card.name, card.kind])).toEqual([['Settings', 'Change a setting', 'change']]);
  });

  it('fills the setting and the new value from the text', async () => {
    const [card] = (await ask('notice period 60 days')).cards;
    expect(card?.fields.map((field) => [field.id, field.state, field.valueLabel])).toEqual([
      ['setting', 'filled', 'Notice period'],
      ['value', 'filled', '60'],
    ]);
  });

  it('shows the old value changing to the new one, and what Confirm will save', async () => {
    const [card] = (await ask('notice period 60 days')).cards;
    expect(card?.comparison).toEqual({ label: 'Notice period', from: '30 days', to: '60 days' });
    expect(card?.confirm).toEqual({ key: 'notice_period_days', value: 60 });
    expect(card?.refusal).toBeNull();
  });

  it('says it applies to all the tenant’s active members, counted as the Members list counts them', async () => {
    const count = activeMembers(puls);
    expect(count).toBeGreaterThan(1);
    const [card] = (await ask('notice period 60 days')).cards;
    expect(card?.consequence).toBe(
      `The change applies to all ${count} active members of Puls Träning. Notice already given keeps its dates.`,
    );
  });

  it('counts the asking tenant’s members only', async () => {
    const count = activeMembers(nordic);
    expect(count).not.toBe(activeMembers(puls));
    const [card] = (await ask('notice period 60 days', { tenant: nordic })).cards;
    // Nordic Fitness Group is Norwegian here or Swedish: either way the count is grouped with a space.
    expect(card?.consequence?.replace(/\s/g, '')).toContain(`appliestoall${count}activemembersofNordicFitnessGroup.`);
  });

  it('compares against the value the tenant has set, not the default', async () => {
    tenantsRepo.setSetting(scopeFor(puls), 'access_grace_hours', '24', NOW);
    try {
      const [card] = (await ask('set access grace to 72 hours')).cards;
      expect(card?.comparison).toEqual({ label: 'Access grace', from: '24 hours', to: '72 hours' });
      expect(card?.consequence).not.toContain('Notice already given');
    } finally {
      tenantsRepo.clearSetting(scopeFor(puls), 'access_grace_hours');
    }
  });

  it('refuses a value outside the setting’s range in the Settings page’s words, with no Confirm', async () => {
    const [card] = (await ask('notice period 400 days')).cards;
    expect(card).toMatchObject({
      refusal: 'Must be between 0 and 180.',
      consequence: null,
      comparison: null,
      personalDataNotice: null,
      confirm: null,
    });
  });

  it('previews with a value the owner set by hand', async () => {
    const [card] = (await ask('notice period 400 days', { pinned: { 'change-setting': { value: '90' } } })).cards;
    expect(card?.comparison).toEqual({ label: 'Notice period', from: '30 days', to: '90 days' });
    expect(card?.confirm).toEqual({ key: 'notice_period_days', value: 90 });
  });

  it('gives no comparison and no Confirm until the text gives the new value', async () => {
    const [card] = (await ask('change the notice period')).cards;
    expect(card?.fields.map((field) => [field.id, field.state])).toEqual([
      ['setting', 'filled'],
      ['value', 'skeleton'],
    ]);
    expect(card).toMatchObject({ comparison: null, consequence: null, refusal: null, confirm: null });
  });

  it.each(['site_manager', 'front_desk'] as const)('returns no card at all to the %s, the same as no match', async (role) => {
    const { cards, engine } = await ask('notice period 60 days', { role });
    expect(cards).toEqual([]);
    expect(JSON.stringify(engine.calls)).not.toContain('change-setting.');
  });

  it('still returns the freeze card to the owner for a freeze', async () => {
    const { cards } = await ask('freeze somebody for 2 months injury');
    expect(cards.map((card) => card.name)).toEqual(['Freeze a subscription']);
    expect(cards[0]?.comparison).toBeNull();
  });

  it('writes nothing: the setting is as it was after any number of asks', async () => {
    await ask('notice period 60 days');
    expect(tenantsRepo.getSettings(scopeFor(puls)).noticePeriodDays).toBe(30);
  });
});
