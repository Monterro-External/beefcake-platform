/**
 * User story 33: a notice in the intent card when the typed text holds
 * personal data. The decision model is asked once per pause, with the other
 * questions, whether the text holds personal data; at 0.50 or more every
 * intent card carries the notice. The fake answers yes for a looked-up member
 * name, an email, a phone number or a card id typed in the text.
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
import { PERSONAL_DATA_NOTICE } from '@/domain/intent-opt-in';
import {
  INTENTS,
  type MemberCandidate,
  PERSONAL_DATA_QUESTION,
  buildQuestions,
  holdsPersonalData,
} from '@/domain/intents';
import { createFakeIntentEngine, createIntegrations } from '@/integrations';

describe('the personal-data question', () => {
  it('is asked in the one decide call, beside the on-topic check', () => {
    expect(buildQuestions(INTENTS, [])[PERSONAL_DATA_QUESTION]).toMatchObject({ type: 'yes_no' });
  });

  it('holds personal data from 0.50', () => {
    expect(holdsPersonalData({ [PERSONAL_DATA_QUESTION]: { type: 'yes_no', probability: 0.5 } })).toBe(true);
    expect(holdsPersonalData({ [PERSONAL_DATA_QUESTION]: { type: 'yes_no', probability: 0.49 } })).toBe(false);
    expect(holdsPersonalData({})).toBe(false);
  });

  it('is one sentence naming both vendors and where each is', () => {
    expect(PERSONAL_DATA_NOTICE).toBe(
      'The text you typed contains personal data and goes to TypeSafe (United States) and Grunden (Sweden).',
    );
  });
});

describe('the fake decision model on personal data', () => {
  const sara: MemberCandidate = { memberId: 'mem_1', name: 'Sara Lind', siteName: 'Solna', joinedYear: 2024 };

  async function personal(text: string, candidates: readonly MemberCandidate[] = []): Promise<number> {
    const outcome = await createFakeIntentEngine().decide({ text, questions: buildQuestions(INTENTS, candidates) });
    if (!outcome.ok) throw new Error('the fake answered nothing');
    const answer = outcome.answers[PERSONAL_DATA_QUESTION];
    return answer?.type === 'yes_no' ? answer.probability : -1;
  }

  it('says yes for a looked-up member name in the text', async () => {
    expect(await personal('freeze sara lind 2 months', [sara])).toBeGreaterThanOrEqual(0.5);
  });

  it('says yes for an email, a phone number or a card id', async () => {
    expect(await personal('register Erik erik.holm@example.se')).toBeGreaterThanOrEqual(0.5);
    expect(await personal('find +46701234567')).toBeGreaterThanOrEqual(0.5);
    expect(await personal('find card_00a4')).toBeGreaterThanOrEqual(0.5);
  });

  it('says no for a task with nobody in it', async () => {
    expect(await personal('freeze a subscription')).toBeLessThan(0.5);
    expect(await personal('notice period 60 days')).toBeLessThan(0.5);
  });
});

describe('an intent card for text with personal data', () => {
  let dir: string;
  let connection: Connection;
  let puls: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-personal-'));
    const path = join(dir, 'intent-personal.db');
    runMigrations(path);
    connection = openDatabase(path);
    seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-personal-test', scale: SCALES.tiny });
    puls = (connection.sqlite.prepare('select id from tenants where name = ?').get('Puls Träning') as { id: string }).id;
    tenantsRepo.setSetting(scope(), 'flag_intent_box', 'true', '2026-08-26T08:00:00.000Z');
  });

  afterAll(() => {
    connection.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function scope() {
    return tenantScope(puls, { db: connection.db });
  }

  async function cardsFor(text: string) {
    const outcome = await askIntents(
      scope(),
      { text, role: 'front_desk', today: PINNED_TODAY },
      createIntegrations({ env: {} }),
    );
    if (!('available' in outcome) || !outcome.available) throw new Error('no answer');
    return outcome.cards;
  }

  it('carries the notice on every intent card', async () => {
    const cards = await cardsFor('find anna.berg@example.se');
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) expect(card.personalDataNotice).toBe(PERSONAL_DATA_NOTICE);
  });

  it('carries no notice when the text holds none', async () => {
    const cards = await cardsFor('freeze a subscription');
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) expect(card.personalDataNotice).toBeNull();
  });
});
