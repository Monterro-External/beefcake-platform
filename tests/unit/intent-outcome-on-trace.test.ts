/**
 * Each intent card's outcome on its Langfuse trace (BCPLA-106): the ask's
 * trace id travels to the browser with the answer, comes back with the usage
 * event, and the server adds one score `outcome` (confirmed, corrected or
 * dismissed) to that trace after the response. A Langfuse failure is dropped:
 * the usage event is recorded as before and nothing reaches the browser.
 *
 * Against a throwaway database, the fake trace log and, for the live client,
 * an injected `fetch`. No network.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { answerLine, readAnswers } from '@/app/(tenant)/app/_intent/answer-stream';
import { sendScore } from '@/app/(tenant)/app/_intent/log';
import { recordUsage } from '@/app/(tenant)/app/_intent/usage';
import { createUsageTracker, type SentUsage, type ViewReported } from '@/app/(tenant)/app/_intent/usage-tracker';
import * as observabilityRepo from '@/db/repositories/observability';
import { type TenantScope, tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { tenants } from '@/db/schema';
import { OUTCOME_SCORE, outcomeOf, outcomeScore, traceScore } from '@/domain/intent-log';
import type { AskAnswer } from '@/domain/intents';
import { createFakeTraceLog, createLiveTraceLog } from '@/integrations';
import { type TestDb, createTestDb } from '../helpers/test-db';

const FREEZE = 'freeze-subscription';
const AT = '2026-08-26T08:00:00.000Z';
const TRACE_ID = '0b5c8f9e-3a1d-4c2b-9e7f-6d5a4b3c2d1e';

describe('the outcome of an intent card', () => {
  it('is confirmed when Confirm went through with no field corrected by hand', () => {
    expect(outcomeOf({ event: 'confirmed', intentId: FREEZE, msToConfirm: 900, pauses: 1, fieldsCorrected: 0 })).toBe(
      'confirmed',
    );
  });

  it('is corrected when Confirm went through after a field was corrected by hand', () => {
    expect(outcomeOf({ event: 'confirmed', intentId: FREEZE, msToConfirm: 900, pauses: 1, fieldsCorrected: 2 })).toBe(
      'corrected',
    );
  });

  it('is dismissed when the intent cards closed without Confirm', () => {
    expect(outcomeOf({ event: 'dismissed', intentId: FREEZE, msShown: 400 })).toBe('dismissed');
  });

  it('is a score named outcome on the trace, with an id of its own derived from the trace id', () => {
    expect(outcomeScore(TRACE_ID, 'corrected')).toEqual({
      id: `${TRACE_ID}-outcome`,
      traceId: TRACE_ID,
      name: 'outcome',
      value: 'corrected',
    });
    expect(OUTCOME_SCORE).toBe('outcome');
  });

  it('is written by the same seam any other score on a trace uses', () => {
    expect(traceScore(TRACE_ID, 'missed', 'payments')).toEqual({
      id: `${TRACE_ID}-missed`,
      traceId: TRACE_ID,
      name: 'missed',
      value: 'payments',
    });
  });
});

describe('the trace id on its way to the browser', () => {
  function responseOf(lines: readonly string[]): Response {
    return new Response(lines.join(''));
  }

  async function answersOf(response: Response) {
    const answers = [];
    for await (const answer of readAnswers(response)) answers.push(answer);
    return answers;
  }

  it('goes with every answer of the ask', async () => {
    const opened: AskAnswer = { available: true, cards: [] };
    const answers = await answersOf(responseOf([answerLine(opened, TRACE_ID), answerLine(opened, TRACE_ID)]));
    expect(answers.map((answer) => answer.traceId)).toEqual([TRACE_ID, TRACE_ID]);
  });

  it('is absent from an answer sent without one', async () => {
    const answers = await answersOf(responseOf([answerLine({ available: false })]));
    expect(answers).toEqual([{ available: false }]);
  });
});

describe('the trace id on its way back', () => {
  function tracker() {
    const sent: (SentUsage | ViewReported)[] = [];
    let at = 0;
    const usage = createUsageTracker((event) => sent.push(event), () => at);
    return { usage, sent, advance: (ms: number) => (at += ms) };
  }

  it('goes with a confirmed intent card: the trace of the answer it was confirmed on', () => {
    const { usage, sent, advance } = tracker();
    usage.typed('f');
    usage.shown(FREEZE, TRACE_ID);
    advance(1_500);
    usage.confirmed(FREEZE, 0, TRACE_ID);
    expect(sent).toEqual([expect.objectContaining({ event: 'confirmed', intentId: FREEZE, traceId: TRACE_ID })]);
  });

  it('goes with dismissed intent cards: the trace of the last answer that showed them', () => {
    const { usage, sent, advance } = tracker();
    usage.typed('f');
    usage.shown(FREEZE, 'trace-first');
    usage.shown(FREEZE, TRACE_ID);
    advance(800);
    // The answer that closed them showed no card: its trace is not the one that went wrong.
    usage.shown(null, 'trace-empty');
    expect(sent).toEqual([expect.objectContaining({ event: 'dismissed', intentId: FREEZE, traceId: TRACE_ID })]);
  });

  it('is left out when the answer had none', () => {
    const { usage, sent } = tracker();
    usage.typed('f');
    usage.shown(FREEZE);
    usage.left();
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty('traceId');
  });
});

describe('scoring the outcome on the trace', () => {
  let db: TestDb;
  let scope: TenantScope;

  beforeAll(() => {
    db = createTestDb();
    db.db
      .insert(tenants)
      .values({
        id: 'ten_outcome',
        name: 'ten_outcome',
        orgNumber: '556000-0000',
        country: 'SE',
        currency: 'SEK',
        locale: 'sv-SE',
        segment: 'mid',
        planTier: 'growth',
        createdAt: AT,
      })
      .run();
    scope = tenantScope('ten_outcome', { db: db.db, actorId: 'usr_frontdesk', actorRole: 'front_desk' });
    tenantsRepo.setSetting(scope, 'flag_intent_box', 'true', AT);
  });

  afterAll(() => db.cleanup());

  const CONFIRMED = { event: 'confirmed', intentId: FREEZE, msToConfirm: 4_250, pauses: 3, fieldsCorrected: 0 };
  const CORRECTED = { ...CONFIRMED, fieldsCorrected: 1 };
  const DISMISSED = { event: 'dismissed', intentId: FREEZE, msShown: 900 };

  /** One usage event through the route's two steps: recorded now, scored after the response. */
  async function report(body: Record<string, unknown>, log = createFakeTraceLog()) {
    const outcome = recordUsage(scope, { role: 'front_desk', body, at: AT });
    if (outcome.ok && outcome.score !== undefined) await sendScore(log, outcome.score);
    return { outcome, log };
  }

  it.each([
    ['confirmed', CONFIRMED],
    ['corrected', CORRECTED],
    ['dismissed', DISMISSED],
  ] as const)('adds exactly one score %s to the trace of its intent card', async (value, body) => {
    const { outcome, log } = await report({ ...body, traceId: TRACE_ID });
    expect(outcome.ok).toBe(true);
    expect(log.scores).toEqual([{ id: `${TRACE_ID}-outcome`, traceId: TRACE_ID, name: 'outcome', value }]);
  });

  it('adds no score when the usage event came without a trace id', async () => {
    const { outcome, log } = await report(DISMISSED);
    expect(outcome).toEqual({ ok: true });
    expect(log.scores).toEqual([]);
  });

  it('records the usage event and adds no score when the trace id is unreadable', async () => {
    const before = observabilityRepo.listEvents(scope, { action: 'intent.dismissed' }).length;
    const { outcome, log } = await report({ ...DISMISSED, traceId: 'not a trace id' });
    expect(outcome).toEqual({ ok: true });
    expect(log.scores).toEqual([]);
    expect(observabilityRepo.listEvents(scope, { action: 'intent.dismissed' })).toHaveLength(before + 1);
  });

  it('adds no score for a usage event it refuses', async () => {
    const { outcome, log } = await report({ ...DISMISSED, intentId: 'no-such-intent', traceId: TRACE_ID });
    expect(outcome.ok).toBe(false);
    expect(log.scores).toEqual([]);
  });

  it('leaves the usage event as BCPLA-82 decided: the trace id is not in its payload', async () => {
    await report({ ...CORRECTED, msToConfirm: 7_777, traceId: TRACE_ID });
    const recorded = observabilityRepo
      .listEvents(scope, { action: 'intent.confirmed' })
      .map((event) => JSON.parse(event.payloadJson) as unknown)
      .find((payload) => (payload as { ms_to_confirm: number }).ms_to_confirm === 7_777);
    expect(recorded).toEqual({ intent_id: FREEZE, ms_to_confirm: 7_777, pauses: 3, fields_corrected: 1 });
  });

  it('keeps confirm working when Langfuse is down: the event is recorded and the score is dropped', async () => {
    const before = observabilityRepo.listEvents(scope, { action: 'intent.confirmed' }).length;
    const { outcome, log } = await report({ ...CONFIRMED, traceId: TRACE_ID }, createFakeTraceLog({ unavailable: true }));
    expect(outcome.ok).toBe(true);
    expect(log.scores).toEqual([]);
    expect(observabilityRepo.listEvents(scope, { action: 'intent.confirmed' })).toHaveLength(before + 1);
  });

  it('keeps dismiss working when the Langfuse client throws: nothing rejects', async () => {
    const log = createFakeTraceLog({ throws: true });
    const outcome = recordUsage(scope, { role: 'front_desk', body: { ...DISMISSED, traceId: TRACE_ID }, at: AT });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok || outcome.score === undefined) throw new Error('expected a score to send');
    await expect(sendScore(log, outcome.score)).resolves.toBeUndefined();
  });
});

describe('the live client writing a score', () => {
  const KEYS = { baseUrl: 'https://langfuse.test', publicKey: 'pk-test', secretKey: 'sk-test' };
  const BASIC = `Basic ${Buffer.from('pk-test:sk-test').toString('base64')}`;

  function recordingFetch(status: number) {
    const sent: { url: string; init: RequestInit; body: unknown }[] = [];
    const fetch = async (url: string, init: RequestInit): Promise<Response> => {
      sent.push({ url, init, body: JSON.parse(String(init.body)) as unknown });
      return new Response(status === 200 ? '{"id":"score-1"}' : 'nope', { status });
    };
    return { sent, fetch };
  }

  it('posts one categorical score to the trace, with its id, so a repeated beacon overwrites it', async () => {
    const { sent, fetch } = recordingFetch(200);
    const log = createLiveTraceLog({ ...KEYS, fetch });
    await expect(log.score(outcomeScore(TRACE_ID, 'dismissed'))).resolves.toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('https://langfuse.test/api/public/scores');
    expect(sent[0]?.init.method).toBe('POST');
    expect((sent[0]?.init.headers as Record<string, string>).authorization).toBe(BASIC);
    expect(sent[0]?.body).toEqual({
      id: `${TRACE_ID}-outcome`,
      traceId: TRACE_ID,
      name: 'outcome',
      value: 'dismissed',
      dataType: 'CATEGORICAL',
    });
  });

  it('answers a refused score as an outcome, never a throw', async () => {
    const { fetch } = recordingFetch(500);
    const log = createLiveTraceLog({ ...KEYS, fetch });
    await expect(log.score(outcomeScore(TRACE_ID, 'confirmed'))).resolves.toEqual({
      ok: false,
      message: 'Langfuse answered 500.',
    });
  });
});

describe('the fake trace log keeping scores', () => {
  it('replaces a score with the same id, as Langfuse does, so a trace keeps one outcome', async () => {
    const log = createFakeTraceLog();
    await log.score(outcomeScore(TRACE_ID, 'dismissed'));
    await log.score(outcomeScore(TRACE_ID, 'confirmed'));
    expect(log.scores).toEqual([outcomeScore(TRACE_ID, 'confirmed')]);
  });
});
