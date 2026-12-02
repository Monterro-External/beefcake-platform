/**
 * BCPLA-110, ADR-0011: asking in two steps. Step 1 (choose) asks the on-topic
 * check, the personal-data question and the intent catalogue, names and
 * descriptions only. Step 2 (fill) asks the field questions of the intent
 * cards shown, at most three. When the cards shown are the same as on the last
 * pause both steps go in one request; a new winner waits for step 1, and its
 * intent card opens on step 1 with skeleton fields.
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
import type { PlainDate } from '@/domain/dates';
import type { Phrase } from '@/domain/intent-evals';
import { PERSONAL_DATA_NOTICE } from '@/domain/intent-opt-in';
import {
  type AskAnswer,
  INTENTS,
  INTENT_QUESTION,
  type IntentCard,
  type MemberCandidate,
  ON_TOPIC_QUESTION,
  PERSONAL_DATA_QUESTION,
  VIEW_QUESTION,
  buildChooseQuestions,
  buildFillQuestions,
  buildQuestions,
  intentsFor,
  shownIntents,
} from '@/domain/intents';
import { type FakeIntentEngine, createIntegrations } from '@/integrations';
import { type AskResult, type MeasuredCall, measurementSummary, runMeasurement } from '@/intent-measure/run';

const FREEZE = INTENTS.find((intent) => intent.id === 'freeze-subscription')!;
const FIND = INTENTS.find((intent) => intent.id === 'find-member')!;
const SARA: MemberCandidate = { memberId: 'mem_1', name: 'Sara Lind', siteName: 'Solna', joinedYear: 2024 };
const CHOOSE = [INTENT_QUESTION, ON_TOPIC_QUESTION, PERSONAL_DATA_QUESTION];
/** Step 1 of an ask also asks the view question (the view map, BCPLA-112). */
const ASK_CHOOSE = [INTENT_QUESTION, VIEW_QUESTION, ON_TOPIC_QUESTION, PERSONAL_DATA_QUESTION];

describe('the two parts of a pause’s questions', () => {
  it('chooses with the on-topic check, the personal-data question and the catalogue’s names and descriptions only', () => {
    const questions = buildChooseQuestions(INTENTS);
    expect(Object.keys(questions)).toEqual(CHOOSE);
    expect(questions[INTENT_QUESTION]).toMatchObject({
      type: 'choice',
      options: Object.fromEntries(INTENTS.map((intent) => [intent.name, intent.description])),
    });
  });

  it('fills with the field questions of the given intents and nothing else', () => {
    const keys = Object.keys(buildFillQuestions([FREEZE], [SARA]));
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every((key) => key.startsWith(`${FREEZE.id}.`))).toBe(true);
  });

  it('asks every question of a pause when both parts go in one request, as before', () => {
    const intents = intentsFor('front_desk');
    expect(buildQuestions(intents, [SARA], INTENTS)).toEqual({
      ...buildChooseQuestions(INTENTS),
      ...buildFillQuestions(intents, [SARA]),
    });
  });
});

describe('the intent cards whose fields go with step 1', () => {
  it('are none on a first pause', () => {
    expect(shownIntents(INTENTS, [])).toEqual([]);
  });

  it('are the intents shown on the last pause, in the catalogue’s order', () => {
    expect(shownIntents(INTENTS, ['find-member', 'freeze-subscription'])).toEqual([FREEZE, FIND]);
  });

  it('leave out an intent shown that the role may not do, or that is not in the catalogue', () => {
    expect(shownIntents(intentsFor('front_desk'), ['change-setting', 'no-such-intent', 'find-member'])).toEqual([FIND]);
  });
});

// ---------------------------------------------------------------------------
// The ask, against a seeded database and the fake engine
// ---------------------------------------------------------------------------

let dir: string;
let connection: Connection;
let puls: string;
const TEXT = 'freeze sara lind 2 months injury';
const NOW = '2026-08-26T08:00:00.000Z';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-two-steps-'));
  const path = join(dir, 'intent-two-steps.db');
  runMigrations(path);
  connection = openDatabase(path);
  seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-two-steps-test', scale: SCALES.tiny });
  puls = (connection.sqlite.prepare('select id from tenants where name = ?').get('Puls Träning') as { id: string }).id;
  const { sqlite } = connection;
  const site = sqlite.prepare('select id from sites where tenant_id = ? order by id limit 1').get(puls) as { id: string };
  const plan = sqlite.prepare('select id from plans where tenant_id = ? order by id limit 1').get(puls) as { id: string };
  sqlite
    .prepare(
      `insert into members (id, tenant_id, home_site_id, name, email, phone, status, card_id, birth_year, joined_on, created_at)
       values ('mem_twosteps', ?, ?, 'Sara Lind', 'sara@example.se', '+46700000000', 'active', null, 1990, '2024-03-01', ?)`,
    )
    .run(puls, site.id, NOW);
  sqlite
    .prepare(
      `insert into subscriptions (id, tenant_id, member_id, plan_id, status, started_on, binding_until, created_at)
       values ('sub_twosteps', ?, 'mem_twosteps', ?, 'active', '2024-03-01', null, ?)`,
    )
    .run(puls, plan.id, NOW);
});

afterAll(() => {
  connection.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

async function ask(text: string, over: Partial<AskInput> = {}) {
  const integrations = createIntegrations();
  const engine = integrations.intent as FakeIntentEngine;
  const opened: { answer: AskAnswer; calls: number }[] = [];
  const outcome = await askIntents(
    tenantScope(puls, { db: connection.db }),
    {
      text,
      role: 'front_desk',
      today: PINNED_TODAY,
      onOpen: (answer) => opened.push({ answer, calls: engine.calls.length }),
      ...over,
    },
    integrations,
  );
  if ('aborted' in outcome || !outcome.available) throw new Error('expected an answer');
  const decides = engine.calls.filter((call) => call.model === 'decide').map((call) => Object.keys(call.asked));
  return { cards: outcome.cards, decides, opened };
}

function state(card: IntentCard | undefined, id: string): [string, string | null] {
  const field = card?.fields.find((f) => f.id === id);
  if (field === undefined) throw new Error(`no field ${id}`);
  return [field.state, field.valueLabel];
}

describe('an ask in two steps', () => {
  it('sends no field questions on a first pause', async () => {
    const { decides } = await ask(TEXT);
    expect(decides[0]).toEqual(ASK_CHOOSE);
  });

  it('sends Freeze’s field questions only, with step 1, when Freeze is shown', async () => {
    const { decides, cards } = await ask(TEXT, { shown: ['freeze-subscription'] });
    expect(decides).toHaveLength(1);
    const fields = decides[0]!.filter((key) => !ASK_CHOOSE.includes(key));
    expect(fields.length).toBeGreaterThan(0);
    expect(fields.every((key) => key.startsWith('freeze-subscription.'))).toBe(true);
    expect(state(cards[0], 'member')).toEqual(['filled', 'Sara Lind']);
  });

  it('makes a second request for a new winner, and opens its intent card on the first with skeleton fields', async () => {
    const { decides, opened, cards } = await ask(TEXT);
    expect(decides).toHaveLength(2);
    expect(decides[1]!.every((key) => key.startsWith('freeze-subscription.'))).toBe(true);

    expect(opened).toHaveLength(1);
    expect(opened[0]?.calls).toBe(1);
    const first = opened[0]?.answer;
    if (first === undefined || !first.available) throw new Error('expected cards');
    expect(first.cards.map((card) => card.intentId)).toEqual(['freeze-subscription']);
    expect(state(first.cards[0], 'member')).toEqual(['skeleton', null]);

    expect(cards.map((card) => card.intentId)).toEqual(['freeze-subscription']);
    expect(state(cards[0], 'member')).toEqual(['filled', 'Sara Lind']);
    expect(state(cards[0], 'months')).toEqual(['filled', '2']);
  });

  it('asks only the new winner’s fields when another card is already shown', async () => {
    const { decides } = await ask(TEXT, { shown: ['find-member'] });
    expect(decides).toHaveLength(2);
    expect(decides[0]!.filter((key) => !ASK_CHOOSE.includes(key)).every((key) => key.startsWith('find-member.'))).toBe(true);
    expect(decides[1]!.every((key) => key.startsWith('freeze-subscription.'))).toBe(true);
  });

  it('makes one request, and no second, when nothing wins', async () => {
    const { decides, opened, cards } = await ask('order pizza for the office');
    expect(cards).toEqual([]);
    expect(decides).toEqual([ASK_CHOOSE]);
    expect(opened).toEqual([]);
  });

  it('still says the text holds personal data when a member is named on a first pause', async () => {
    const { cards } = await ask(TEXT);
    expect(cards[0]?.personalDataNotice).toBe(PERSONAL_DATA_NOTICE);
  });
});

describe('the measurement summary', () => {
  it('reports the time per ask, from the first call to the answer', async () => {
    const phrase: Phrase = {
      lang: 'en',
      kind: 'full',
      text: TEXT,
      expect: 'freeze-subscription',
      mustPass: false,
      source: 'written',
      split: 'tuning',
    };
    const decide = (elapsedMs: number): MeasuredCall => ({
      model: 'decide',
      engine: 'test-engine',
      version: 'v',
      ok: true,
      tokens: null,
      elapsedMs,
    });
    let clock = 0;
    const answered: AskResult = {
      ok: true,
      answer: { firstCard: 'freeze-subscription', typed: [] },
      cards: [],
      calls: [decide(150), decide(140)],
    };
    const measurement = await runMeasurement({
      phrases: [phrase],
      runs: 1,
      day: '2026-12-02' as PlainDate,
      versions: { decide: 'v', read: 'w' },
      log: null,
      now: () => new Date((clock += 310)),
      ask: () => Promise.resolve(answered),
    });
    const summary = measurementSummary(measurement, 'result.json');
    expect(summary).toContain('Ask p50 / p95 ms');
    expect(summary).toMatch(/\| 150 \/ 150 \| 310 \/ 310 \|/);
  });
});

describe('an ask whose new intent cards have no field questions', () => {
  it('makes no second request when the only new winner is Find a member, which has no fields', async () => {
    const { decides, opened, cards } = await ask('find sara lind');
    expect(cards.map((card) => card.intentId)).toEqual(['find-member']);
    expect(decides).toEqual([ASK_CHOOSE]);
    expect(opened).toEqual([]);
  });
});
