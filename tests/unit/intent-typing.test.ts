/**
 * Typing in the intent box (BCPLA-90): the completion and its keys, what the
 * box remembers of text already typed, and, at the ask seam, the appear and
 * stay thresholds, that typing saves nothing, and the ask after a confirm.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAnswerMemory } from '@/app/(tenant)/app/_intent/answer-memory';
import { type AskInput, askIntents } from '@/app/(tenant)/app/_intent/ask';
import { completionFor } from '@/app/(tenant)/app/_intent/completion';
import { isAcceptKey, isActKey } from '@/app/(tenant)/app/_intent/keys';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import { tenantScope } from '@/db/repositories/scope';
import * as subscriptionsRepo from '@/db/repositories/subscriptions';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import type { IntentCard } from '@/domain/intents';
import { type FakeIntentScript, createIntegrations } from '@/integrations';

const NAMES = ['Freeze a subscription', 'End a freeze', 'Find a member'];
const PLAIN = { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };

describe('the completion', () => {
  it('is the rest of the intent name the typed text starts, whatever its case', () => {
    expect(completionFor('freeze a sub', NAMES)).toBe('scription');
    expect(completionFor('FREEZE A SUB', NAMES)).toBe('scription');
    expect(completionFor('End', NAMES)).toBe(' a freeze');
  });

  it('takes the first name that fits, so the most probable intent wins', () => {
    expect(completionFor('f', NAMES)).toBe('reeze a subscription');
    expect(completionFor('f', ['Find a member', ...NAMES])).toBe('ind a member');
  });

  it('is nothing for empty text, text no intent name starts with, or a name typed in full', () => {
    expect(completionFor('', NAMES)).toBe('');
    expect(completionFor('freeze sara lind', NAMES)).toBe('');
    expect(completionFor('freeze a subscription', NAMES)).toBe('');
    expect(completionFor(' freeze', NAMES)).toBe('');
  });
});

describe('the intent box’s keys', () => {
  it('Tab alone accepts the completion; Shift+Tab still moves back', () => {
    expect(isAcceptKey({ ...PLAIN, key: 'Tab' })).toBe(true);
    expect(isAcceptKey({ ...PLAIN, key: 'Tab', shiftKey: true })).toBe(false);
    expect(isAcceptKey({ ...PLAIN, key: 'Tab', ctrlKey: true })).toBe(false);
    expect(isAcceptKey({ ...PLAIN, key: 'Enter' })).toBe(false);
  });

  it('Enter alone acts on the first intent card', () => {
    expect(isActKey({ ...PLAIN, key: 'Enter' })).toBe(true);
    expect(isActKey({ ...PLAIN, key: 'Enter', metaKey: true })).toBe(false);
    expect(isActKey({ ...PLAIN, key: 'Tab' })).toBe(false);
  });
});

describe('what the intent box remembers of text already typed', () => {
  const card = (name: string) => ({ name }) as IntentCard;

  it('gives back the answer for text typed before, so deleting shows each earlier stage at once', () => {
    const memory = createAnswerMemory();
    memory.remember('freeze sara', {}, [card('short')]);
    memory.remember('freeze sara lind 2 months', {}, [card('long')]);
    expect(memory.recall('freeze sara', {})).toEqual([card('short')]);
    expect(memory.recall('freeze sara l', {})).toBeNull();
  });

  it('keeps answers apart by the values staff set by hand', () => {
    const memory = createAnswerMemory();
    memory.remember('freeze sara', {}, [card('as read')]);
    const pinned = { 'freeze-subscription': { months: '1' } };
    expect(memory.recall('freeze sara', pinned)).toBeNull();
    memory.remember('freeze sara', pinned, [card('one month')]);
    expect(memory.recall('freeze sara', pinned)).toEqual([card('one month')]);
    expect(memory.recall('freeze sara', {})).toEqual([card('as read')]);
  });

  it('remembers an answer of no intent cards as an answer', () => {
    const memory = createAnswerMemory();
    memory.remember('order pizza', {}, []);
    expect(memory.recall('order pizza', {})).toEqual([]);
  });

  it('forgets everything on request, as after a confirm, when the answers are out of date', () => {
    const memory = createAnswerMemory();
    memory.remember('freeze sara', {}, [card('before')]);
    memory.forget();
    expect(memory.recall('freeze sara', {})).toBeNull();
  });

  it('drops the oldest answer beyond its limit', () => {
    const memory = createAnswerMemory(2);
    memory.remember('a', {}, []);
    memory.remember('b', {}, []);
    memory.remember('c', {}, []);
    expect(memory.recall('a', {})).toBeNull();
    expect(memory.recall('b', {})).toEqual([]);
    expect(memory.recall('c', {})).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The ask seam
// ---------------------------------------------------------------------------

let dir: string;
let connection: Connection;
let puls: string;

const TEXT = 'freeze tyra typingsson 1 month travel';
const NOW = '2026-08-26T08:00:00.000Z';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-typing-'));
  const path = join(dir, 'intent-typing.db');
  runMigrations(path);
  connection = openDatabase(path);
  seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-typing-test', scale: SCALES.tiny });
  const { sqlite } = connection;
  puls = (sqlite.prepare("select id from tenants where name = 'Puls Träning'").get() as { id: string }).id;
  const site = sqlite.prepare('select id from sites where tenant_id = ? order by id limit 1').get(puls) as { id: string };
  const plan = sqlite.prepare('select id from plans where tenant_id = ? order by id limit 1').get(puls) as { id: string };
  sqlite
    .prepare(
      `insert into members (id, tenant_id, home_site_id, name, email, phone, status, card_id, birth_year, joined_on, created_at)
       values ('mem_typing', ?, ?, 'Tyra Typingsson', 'tyra@example.se', '+46700000000', 'active', null, 1990, '2024-03-01', ?)`,
    )
    .run(puls, site.id, NOW);
  sqlite
    .prepare(
      `insert into subscriptions (id, tenant_id, member_id, plan_id, status, started_on, binding_until, created_at)
       values ('sub_typing', ?, 'mem_typing', ?, 'active', '2024-03-01', null, ?)`,
    )
    .run(puls, plan.id, NOW);
});

afterAll(() => {
  connection.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

function scope() {
  return tenantScope(puls, { db: connection.db });
}

async function ask(
  text: string,
  over: Partial<AskInput> & { script?: FakeIntentScript } = {},
): Promise<readonly IntentCard[]> {
  const { script, ...input } = over;
  const outcome = await askIntents(
    scope(),
    { text, role: 'front_desk', today: PINNED_TODAY, ...input },
    createIntegrations({ intentScript: script }),
  );
  if ('aborted' in outcome || !outcome.available) throw new Error('the ask gave no answer');
  return outcome.cards;
}

/** The decision model gives Freeze a subscription this probability for `TEXT`. */
function withIntentAt(probability: number): FakeIntentScript {
  return { answers: [{ text: TEXT, decide: { intent: { 'Freeze a subscription': probability } } }] };
}

function writes(): number {
  return (connection.sqlite.prepare('select total_changes() as n').get() as { n: number }).n;
}

describe('appear and stay', () => {
  it('opens an intent card at 0.40 and not under it', async () => {
    expect(await ask(TEXT, { script: withIntentAt(0.4) })).toHaveLength(1);
    expect(await ask(TEXT, { script: withIntentAt(0.39) })).toEqual([]);
  });

  it('keeps an intent card that is on screen down to 0.25, so it does not flicker', async () => {
    const shown = ['freeze-subscription'];
    expect(await ask(TEXT, { shown, script: withIntentAt(0.39) })).toHaveLength(1);
    expect(await ask(TEXT, { shown, script: withIntentAt(0.25) })).toHaveLength(1);
    expect(await ask(TEXT, { shown, script: withIntentAt(0.24) })).toEqual([]);
  });
});

describe('typing is safe', () => {
  it('an ask writes nothing, so staff who delete the text or leave the page have saved nothing', async () => {
    const before = writes();
    const freezes = subscriptionsRepo.listFreezes(scope(), 'sub_typing');

    const [card] = await ask(TEXT);
    expect(card?.confirm).not.toBeNull();
    await ask('freeze tyra', { shown: ['freeze-subscription'] });
    await ask(TEXT, { pinned: { 'freeze-subscription': { months: '2', reason: 'injury' } } });
    await ask('order pizza for the office');

    expect(writes()).toBe(before);
    expect(subscriptionsRepo.listFreezes(scope(), 'sub_typing')).toEqual(freezes);
  });
});

describe('the ask after a confirm', () => {
  it('reads what the confirm changed: the same text now gets the refusal instead of Confirm', async () => {
    const [before] = await ask(TEXT);
    expect(before).toMatchObject({ refusal: null });
    const confirm = before?.confirm;
    if (confirm === null || confirm === undefined) throw new Error('the card offers no Confirm');

    // What the freeze action saves on Confirm: the period the card stated, 26 August to 25 September.
    subscriptionsRepo.insertFreeze(scope(), {
      id: 'frz_typing',
      subscriptionId: String(confirm.subscriptionId),
      startsOn: String(confirm.startsOn),
      endsOn: '2026-09-25',
      months: 1,
      reason: 'travel',
      createdAt: NOW,
    });

    const [after] = await ask(TEXT);
    expect(after).toMatchObject({
      refusal: 'The member already has a freeze covering those dates.',
      consequence: null,
      confirm: null,
    });
  });
});
