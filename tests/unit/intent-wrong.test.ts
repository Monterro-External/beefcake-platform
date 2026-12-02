/**
 * "Wrong?" on an intent card (BCPLA-116): staff report a mistake in one click.
 *
 * Pressing it closes the intent cards and thanks staff. It is sent as the usage
 * event `intent.dismissed`, unchanged, so the outcome report and BCPLA-82's
 * measures count it as dismissed, and it adds exactly one score to the ask's
 * trace: `outcome` = `reported`, never `dismissed` first. A Langfuse failure is
 * dropped and never keeps the card open.
 *
 * Against a throwaway database and the fake trace log. No network.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sendScore } from '@/app/(tenant)/app/_intent/log';
import { recordUsage } from '@/app/(tenant)/app/_intent/usage';
import { createUsageTracker, type SentUsage, type ViewReported } from '@/app/(tenant)/app/_intent/usage-tracker';
import { ReportedThanks, THANKS_TEXT, WRONG_LABEL, WrongButton } from '@/app/(tenant)/app/_intent/wrong';
import * as observabilityRepo from '@/db/repositories/observability';
import { type TenantScope, tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { tenants } from '@/db/schema';
import { outcomeOf } from '@/domain/intent-log';
import { NO_USAGE, reported, shown, typed } from '@/domain/intent-usage';
import { createFakeTraceLog } from '@/integrations';
import { type TestDb, createTestDb } from '../helpers/test-db';

const FREEZE = 'freeze-subscription';
const FIND = 'find-member';
const AT = '2026-08-26T08:00:00.000Z';
const TRACE_ID = '0b5c8f9e-3a1d-4c2b-9e7f-6d5a4b3c2d1e';
const OTHER_TRACE = '7c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f';

describe('reporting an intent card as wrong', () => {
  it('is a dismissal of the reported intent, marked reported, for as long as the cards were shown', () => {
    const open = shown(typed(NO_USAGE, 'f', 0), FREEZE, 100).usage;
    const result = reported(open, FREEZE, 1_300);
    expect(result.dismissed).toEqual({ event: 'dismissed', intentId: FREEZE, msShown: 1_200, reported: true });
  });

  it('names the intent of the card it was pressed on, even when that card is not the top one', () => {
    const open = shown(typed(NO_USAGE, 'f', 0), FREEZE, 100).usage;
    expect(reported(open, FIND, 600).dismissed).toMatchObject({ intentId: FIND, reported: true });
  });

  it('closes the intent cards: the cards going away after it is no second dismissal', () => {
    const open = shown(typed(NO_USAGE, 'f', 0), FREEZE, 100).usage;
    const after = reported(open, FREEZE, 900).usage;
    expect(shown(after, null, 1_000).dismissed).toBeNull();
  });

  it('is still a report after another intent card of the same task was confirmed', () => {
    const open = { ...shown(typed(NO_USAGE, 'f', 0), FREEZE, 100).usage, confirmed: true };
    expect(reported(open, FIND, 500).dismissed).toMatchObject({ event: 'dismissed', intentId: FIND, reported: true });
  });

  it('has the outcome reported, not dismissed', () => {
    expect(outcomeOf({ event: 'dismissed', intentId: FREEZE, msShown: 400, reported: true })).toBe('reported');
    expect(outcomeOf({ event: 'dismissed', intentId: FREEZE, msShown: 400 })).toBe('dismissed');
  });
});

describe('the usage tracker on Wrong?', () => {
  function tracker(send?: (event: SentUsage | ViewReported) => void) {
    const sent: (SentUsage | ViewReported)[] = [];
    let at = 0;
    const usage = createUsageTracker(send ?? ((event) => sent.push(event)), () => at);
    return { usage, sent, advance: (ms: number) => (at += ms) };
  }

  it('sends exactly one event: the reported dismissal, with the trace of the answer that showed the card', () => {
    const { usage, sent, advance } = tracker();
    usage.typed('f');
    usage.shown(FREEZE, TRACE_ID);
    advance(700);
    usage.reported(FREEZE);
    // The box then shows no intent card, and staff may leave the page.
    usage.shown(null);
    usage.left();
    expect(sent).toEqual([{ event: 'dismissed', intentId: FREEZE, msShown: 700, reported: true, traceId: TRACE_ID }]);
  });

  it('never sends a later outcome on a reported trace, so the reported score is not replaced', () => {
    const { usage, sent } = tracker();
    usage.typed('f');
    usage.shown(FREEZE, TRACE_ID);
    usage.reported(FREEZE);
    // Staff type the same text again: the remembered answer, with its trace, opens and is closed.
    usage.typed('fr');
    usage.shown(FREEZE, TRACE_ID);
    usage.shown(null);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(expect.objectContaining({ event: 'dismissed', intentId: FREEZE }));
    expect(sent[1]).not.toHaveProperty('traceId');
  });

  it('still sends the outcome of a later ask with a trace of its own', () => {
    const { usage, sent } = tracker();
    usage.typed('f');
    usage.shown(FREEZE, TRACE_ID);
    usage.reported(FREEZE);
    usage.typed('find');
    usage.shown(FIND, OTHER_TRACE);
    usage.shown(null);
    expect(sent[1]).toEqual(expect.objectContaining({ intentId: FIND, traceId: OTHER_TRACE }));
  });

  it('closes the card even when the event cannot be sent', () => {
    const { usage } = tracker(() => {
      throw new Error('no network');
    });
    usage.typed('f');
    usage.shown(FREEZE, TRACE_ID);
    expect(() => usage.reported(FREEZE)).not.toThrow();
  });
});

describe('recording a reported intent card', () => {
  let db: TestDb;
  let scope: TenantScope;

  beforeAll(() => {
    db = createTestDb();
    db.db
      .insert(tenants)
      .values({
        id: 'ten_wrong',
        name: 'ten_wrong',
        orgNumber: '556000-0001',
        country: 'SE',
        currency: 'SEK',
        locale: 'sv-SE',
        segment: 'mid',
        planTier: 'growth',
        createdAt: AT,
      })
      .run();
    scope = tenantScope('ten_wrong', { db: db.db, actorId: 'usr_frontdesk', actorRole: 'front_desk' });
    tenantsRepo.setSetting(scope, 'flag_intent_box', 'true', AT);
  });

  afterAll(() => db.cleanup());

  const REPORTED = { event: 'dismissed', intentId: FREEZE, msShown: 1_234, reported: true, traceId: TRACE_ID };

  async function report(body: Record<string, unknown>, log = createFakeTraceLog()) {
    const outcome = recordUsage(scope, { role: 'front_desk', body, at: AT });
    if (outcome.ok && outcome.score !== undefined) await sendScore(log, outcome.score);
    return { outcome, log };
  }

  function dismissedPayloads(): unknown[] {
    return observabilityRepo
      .listEvents(scope, { action: 'intent.dismissed' })
      .map((event) => JSON.parse(event.payloadJson) as unknown);
  }

  it('adds exactly one score to the trace: outcome reported', async () => {
    const { outcome, log } = await report(REPORTED);
    expect(outcome.ok).toBe(true);
    expect(log.scores).toEqual([{ id: `${TRACE_ID}-outcome`, traceId: TRACE_ID, name: 'outcome', value: 'reported' }]);
  });

  it('records intent.dismissed with the payload BCPLA-82 decided, so it counts as dismissed', async () => {
    await report({ ...REPORTED, msShown: 4_321 });
    expect(dismissedPayloads()).toContainEqual({ intent_id: FREEZE, ms_shown: 4_321 });
  });

  it('treats a reported flag in any other shape as a plain dismissal, never a reason to lose the event', async () => {
    const before = dismissedPayloads().length;
    const { outcome, log } = await report({ ...REPORTED, reported: 'yes' });
    expect(outcome.ok).toBe(true);
    expect(log.scores.map((score) => score.value)).toEqual(['dismissed']);
    expect(dismissedPayloads()).toHaveLength(before + 1);
  });

  it('keeps Wrong? working when Langfuse is down: the event is recorded and the score is dropped', async () => {
    const before = dismissedPayloads().length;
    const { outcome, log } = await report(REPORTED, createFakeTraceLog({ unavailable: true }));
    expect(outcome.ok).toBe(true);
    expect(log.scores).toEqual([]);
    expect(dismissedPayloads()).toHaveLength(before + 1);
  });

  it('keeps Wrong? working when the Langfuse client throws: nothing rejects', async () => {
    const outcome = recordUsage(scope, { role: 'front_desk', body: REPORTED, at: AT });
    if (!outcome.ok || outcome.score === undefined) throw new Error('expected a score to send');
    await expect(sendScore(createFakeTraceLog({ throws: true }), outcome.score)).resolves.toBeUndefined();
  });
});

describe('the Wrong? pieces on screen', () => {
  it('Wrong? is a text button', () => {
    const markup = renderToStaticMarkup(createElement(WrongButton, { onReport: () => undefined }));
    expect(WRONG_LABEL).toBe('Wrong?');
    expect(markup).toMatch(/^<button type="button"[^>]*>Wrong\?<\/button>$/);
  });

  it('the thanks is a status message staff hear as well as see', () => {
    const markup = renderToStaticMarkup(createElement(ReportedThanks));
    expect(THANKS_TEXT).toBe("Thanks, we'll look at it.");
    expect(markup).toContain('role="status"');
    expect(markup).toContain('Thanks, we&#x27;ll look at it.');
  });
});
