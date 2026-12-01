/**
 * Missed asks on the trace (BCPLA-117): an on-topic ask that opened no intent
 * card and no view link, followed by the same staff user opening a tenant page
 * by hand within 10 seconds. The browser sends the trace id and the page's view
 * id; the server adds one score `missed`, valued with the view id, to the ask's
 * trace after the response, and records no event. A Langfuse failure is dropped.
 *
 * Driven by the pure rule, by the ask with the scriptable fake engine against a
 * seeded database, by the usage route's seam and by the usage tracker.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { askIntents } from '@/app/(tenant)/app/_intent/ask';
import { sendScore } from '@/app/(tenant)/app/_intent/log';
import { recordUsage } from '@/app/(tenant)/app/_intent/usage';
import { createUsageTracker } from '@/app/(tenant)/app/_intent/usage-tracker';
import { type Connection, openDatabase } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import * as observabilityRepo from '@/db/repositories/observability';
import { type TenantScope, tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { seedDatabase } from '@/db/seed';
import { SCALES } from '@/db/seed/blueprint';
import { PINNED_TODAY } from '@/db/seed/options';
import { MISSED_SCORE } from '@/domain/intent-reading';
import { type AnsweredAsk, MISSED_ASK_WINDOW_MS, missedAsk, missedScore, viewForPath } from '@/domain/intent-missed';
import {
  type AskAnswer,
  type IntentCard,
  INTENT_QUESTION,
  NO_VIEW,
  ON_TOPIC_QUESTION,
  VIEW_QUESTION,
} from '@/domain/intents';
import { type FakeIntentScript, createFakeTraceLog, createIntegrations } from '@/integrations';

const TRACE_ID = '0b5c8f9e-3a1d-4c2b-9e7f-6d5a4b3c2d1e';
const AT = '2026-08-26T08:00:00.000Z';
const ASKED_AT = Date.parse(AT);
const USER = 'usr_frontdesk';

const NOTHING: AskAnswer = { available: true, cards: [], onTopic: true };
const OFF_TOPIC: AskAnswer = { available: true, cards: [] };
const WITH_VIEW: AskAnswer = {
  available: true,
  cards: [],
  onTopic: true,
  view: { viewId: 'classes', name: 'Classes', area: 'Classes', href: '/app/classes' },
};
const WITH_CARD: AskAnswer = {
  available: true,
  cards: [{ intentId: 'freeze-subscription', name: 'Freeze a subscription' } as unknown as IntentCard],
};

function asked(answer: AskAnswer, userId = USER): AnsweredAsk {
  return { at: ASKED_AT, userId, answer };
}

function openedAfter(seconds: number, path = '/app/classes', userId = USER) {
  return { at: ASKED_AT + seconds * 1000, userId, path };
}

// ---------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------

describe('a missed ask', () => {
  it('is a page opened by hand 9 seconds after an on-topic ask that showed nothing, naming its view', () => {
    expect(missedAsk(asked(NOTHING), openedAfter(9))).toBe('classes');
  });

  it('still counts at exactly 10 seconds', () => {
    expect(MISSED_ASK_WINDOW_MS).toBe(10_000);
    expect(missedAsk(asked(NOTHING), openedAfter(10))).toBe('classes');
  });

  it('is not one at 11 seconds, nor a millisecond past 10', () => {
    expect(missedAsk(asked(NOTHING), openedAfter(11))).toBeNull();
    expect(missedAsk(asked(NOTHING), openedAfter(10.001))).toBeNull();
  });

  it('is not one after an ask that showed an intent card', () => {
    expect(missedAsk(asked(WITH_CARD), openedAfter(3))).toBeNull();
  });

  it('is not one after an ask that showed a view link', () => {
    expect(missedAsk(asked(WITH_VIEW), openedAfter(3))).toBeNull();
  });

  it('is not one after an off-topic ask, nor after the intent engine was unavailable', () => {
    expect(missedAsk(asked(OFF_TOPIC), openedAfter(3))).toBeNull();
    expect(missedAsk(asked({ available: false }), openedAfter(3))).toBeNull();
  });

  it('is not one when another staff user opens the page', () => {
    expect(missedAsk(asked(NOTHING, 'usr_owner'), openedAfter(3))).toBeNull();
  });

  it('is not one for a page opened before the ask was answered', () => {
    expect(missedAsk(asked(NOTHING), openedAfter(-1))).toBeNull();
  });

  it('is not one for a page outside the tenant surface', () => {
    expect(missedAsk(asked(NOTHING), openedAfter(3, '/me'))).toBeNull();
    expect(missedAsk(asked(NOTHING), openedAfter(3, '/admin/tenants'))).toBeNull();
  });

  it('names one member’s page as the member view, and the overview at /app', () => {
    expect(missedAsk(asked(NOTHING), openedAfter(3, '/app/members/mem_0000001'))).toBe('member');
    expect(missedAsk(asked(NOTHING), openedAfter(3, '/app'))).toBe('overview');
  });
});

describe('the view of a tenant page', () => {
  it('is found by the view map, with a parameter for an id, ignoring a query and a trailing slash', () => {
    expect(viewForPath('/app/payments')?.id).toBe('payments');
    expect(viewForPath('/app/payments/run_123')?.id).toBe('payment-run');
    expect(viewForPath('/app/members?q=sara')?.id).toBe('members');
    expect(viewForPath('/app/classes/')?.id).toBe('classes');
    expect(viewForPath('/app/members/new')?.id).toBe('new-member');
  });

  it('is none for a path the view map does not hold', () => {
    expect(viewForPath('/app/nowhere')).toBeUndefined();
    expect(viewForPath('/app/members/mem_1/edit')).toBeUndefined();
  });
});

describe('the missed score', () => {
  it('is a score named missed on the ask’s trace, valued with the view id', () => {
    expect(MISSED_SCORE).toBe('missed');
    expect(missedScore(TRACE_ID, 'classes')).toEqual({
      id: `${TRACE_ID}-missed`,
      traceId: TRACE_ID,
      name: 'missed',
      value: 'classes',
    });
  });
});

// ---------------------------------------------------------------------------
// The ask says when it was on-topic yet showed nothing
// ---------------------------------------------------------------------------

describe('an answer with no intent card', () => {
  let dir: string;
  let connection: Connection;
  let puls: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-missed-ask-'));
    const path = join(dir, 'intent-missed-ask.db');
    runMigrations(path);
    connection = openDatabase(path);
    seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-missed-ask-test', scale: SCALES.tiny });
    puls = (connection.sqlite.prepare('select id from tenants where name = ?').get('Puls Träning') as { id: string }).id;
    tenantsRepo.setSetting(tenantScope(puls, { db: connection.db }), 'flag_intent_box', 'true', AT);
  });

  afterAll(() => {
    connection.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function takes(text: string, onTopic: number, intent: Record<string, number>, view?: Record<string, number>): FakeIntentScript {
    return {
      answers: [
        {
          text,
          decide: {
            [ON_TOPIC_QUESTION]: onTopic,
            [INTENT_QUESTION]: intent,
            ...(view === undefined ? {} : { [VIEW_QUESTION]: view }),
          },
        },
      ],
    };
  }

  async function ask(text: string, script: FakeIntentScript) {
    const outcome = await askIntents(
      tenantScope(puls, { db: connection.db }),
      { text, role: 'owner', today: PINNED_TODAY },
      createIntegrations({ intentScript: script }),
    );
    if ('aborted' in outcome || !outcome.available) throw new Error('no answer');
    return outcome;
  }

  it('says it was on-topic when the text fits nothing', async () => {
    const text = 'flytta alla pass till nästa vecka';
    const outcome = await ask(text, takes(text, 0.95, { 'Something else': 0.8 }, { [NO_VIEW]: 0.8 }));
    expect(outcome.cards).toEqual([]);
    expect(outcome.view).toBeUndefined();
    expect(outcome.onTopic).toBe(true);
  });

  it('says nothing of the kind for off-topic text', async () => {
    const text = 'vad blir det för väder i morgon';
    const outcome = await ask(text, takes(text, 0.05, { 'Something else': 0.8 }));
    expect(outcome.cards).toEqual([]);
    expect(outcome.onTopic).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// The usage route's seam
// ---------------------------------------------------------------------------

describe('a missed ask sent by the browser', () => {
  let dir: string;
  let connection: Connection;
  let scope: TenantScope;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'beefcake-intent-missed-usage-'));
    const path = join(dir, 'intent-missed-usage.db');
    runMigrations(path);
    connection = openDatabase(path);
    seedDatabase(connection, { today: PINNED_TODAY, seed: 'intent-missed-usage-test', scale: SCALES.tiny });
    const puls = (connection.sqlite.prepare('select id from tenants where name = ?').get('Puls Träning') as { id: string }).id;
    scope = tenantScope(puls, { db: connection.db, actorId: USER, actorRole: 'front_desk' });
    tenantsRepo.setSetting(scope, 'flag_intent_box', 'true', AT);
  });

  afterAll(() => {
    connection.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const events = () =>
    observabilityRepo.listEvents(scope, { action: 'intent.dismissed' }).length +
    observabilityRepo.listEvents(scope, { action: 'intent.confirmed' }).length;

  it('adds one missed score to the ask’s trace, naming the view, and records no event', async () => {
    const before = events();
    const outcome = recordUsage(scope, {
      role: 'front_desk',
      body: { event: 'missed', viewId: 'classes', traceId: TRACE_ID },
      at: AT,
    });
    expect(outcome.ok).toBe(true);
    const log = createFakeTraceLog();
    if (outcome.ok && outcome.score !== undefined) await sendScore(log, outcome.score);
    expect(log.scores).toEqual([{ id: `${TRACE_ID}-missed`, traceId: TRACE_ID, name: 'missed', value: 'classes' }]);
    expect(events()).toBe(before);
  });

  it('refuses a view not in the view map, one the role may not open, or one with no trace', () => {
    for (const body of [
      { event: 'missed', viewId: 'bookings', traceId: TRACE_ID },
      { event: 'missed', viewId: 'payments', traceId: TRACE_ID },
      { event: 'missed', viewId: 'classes' },
      { event: 'missed', viewId: 'classes', traceId: 'not-a-trace' },
    ]) {
      const outcome = recordUsage(scope, { role: 'front_desk', body, at: AT });
      expect(outcome.ok, JSON.stringify(body)).toBe(false);
    }
  });

  it('drops a Langfuse failure: nothing rejects', async () => {
    const outcome = recordUsage(scope, {
      role: 'front_desk',
      body: { event: 'missed', viewId: 'classes', traceId: TRACE_ID },
      at: AT,
    });
    if (!outcome.ok || outcome.score === undefined) throw new Error('expected a score to send');
    await expect(sendScore(createFakeTraceLog({ throws: true }), outcome.score)).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// The usage tracker
// ---------------------------------------------------------------------------

describe('the usage tracker on a missed ask', () => {
  it('sends the view id and the trace id, and nothing else', () => {
    const sent: unknown[] = [];
    const usage = createUsageTracker((event) => sent.push(event), () => 0);
    usage.missed('classes', TRACE_ID);
    expect(sent).toEqual([{ event: 'missed', viewId: 'classes', traceId: TRACE_ID }]);
  });

  it('leaves navigation unaffected when the send fails', () => {
    const usage = createUsageTracker(() => {
      throw new Error('offline');
    }, () => 0);
    expect(() => usage.missed('classes', TRACE_ID)).not.toThrow();
  });
});
