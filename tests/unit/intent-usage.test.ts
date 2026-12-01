/**
 * Usage events for the intent box (BCPLA-97): what the box measures while one
 * task is typed, with every instant passed in, and, at the server seam, the
 * `intent.confirmed` and `intent.dismissed` events with their fields.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordUsage } from '@/app/(tenant)/app/_intent/usage';
import * as observabilityRepo from '@/db/repositories/observability';
import { type TenantScope, tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { tenants } from '@/db/schema';
import {
  type IntentUsage,
  MAX_USAGE_COUNT,
  MAX_USAGE_MS,
  NO_USAGE,
  confirmed,
  left,
  shown,
  typed,
} from '@/domain/intent-usage';
import { type TestDb, createTestDb } from '../helpers/test-db';
import type { Role } from '@/lib/session';

const FREEZE = 'freeze-subscription';
const SETTING = 'change-setting';

/** Type at these instants (ms), each keystroke leaving text in the box. */
function typedAt(instants: readonly number[], from: IntentUsage = NO_USAGE): IntentUsage {
  return instants.reduce((usage, at) => typed(usage, 'freeze', at), from);
}

describe('a confirmed intent card', () => {
  it('counts the ms from the first keystroke to Confirm', () => {
    const usage = shown(typedAt([1_000, 1_050, 1_100]), FREEZE, 1_400).usage;
    expect(confirmed(usage, FREEZE, 0, 5_250).confirmed).toEqual({
      event: 'confirmed',
      intentId: FREEZE,
      msToConfirm: 4_250,
      pauses: 1,
      fieldsCorrected: 0,
    });
  });

  it('counts a pause for every gap of 200 ms or more in the typing, and the one before Confirm', () => {
    // Gaps: 199 (no), 200 (yes), 50 (no), 1 000 (yes); then 300 before Confirm (yes).
    const usage = typedAt([0, 199, 399, 449, 1_449]);
    expect(confirmed(usage, FREEZE, 0, 1_749).confirmed.pauses).toBe(3);
  });

  it('counts no pause before a Confirm that comes within 200 ms of the last keystroke', () => {
    expect(confirmed(typedAt([0, 100]), FREEZE, 0, 250).confirmed.pauses).toBe(0);
  });

  it('carries the number of fields corrected by hand', () => {
    expect(confirmed(typedAt([0]), FREEZE, 2, 900).confirmed.fieldsCorrected).toBe(2);
  });

  it('measures the next task from its own first keystroke once the text was emptied', () => {
    const emptied = typed(typedAt([0, 5_000]), '  ', 6_000);
    const next = typed(typed(emptied, 'f', 10_000), 'fr', 10_300);
    expect(confirmed(next, FREEZE, 0, 10_400).confirmed).toMatchObject({ msToConfirm: 400, pauses: 1 });
  });

  it('measures a task typed after a Confirm from the first keystroke after it', () => {
    const first = confirmed(typedAt([0, 400]), FREEZE, 0, 2_000).usage;
    const second = typedAt([60_000, 60_500], first);
    expect(confirmed(second, SETTING, 1, 61_000).confirmed).toEqual({
      event: 'confirmed',
      intentId: SETTING,
      msToConfirm: 1_000,
      pauses: 2,
      fieldsCorrected: 1,
    });
  });

  it('measures a second Confirm in the same task from the same first keystroke', () => {
    const first = confirmed(typedAt([0]), FREEZE, 0, 2_000).usage;
    expect(confirmed(first, SETTING, 0, 3_000).confirmed).toMatchObject({ intentId: SETTING, msToConfirm: 3_000 });
  });

  it('is whole ms within bounds, whatever the clock gave', () => {
    const usage = typedAt([0.4]);
    expect(confirmed(usage, FREEZE, 0, 1_000.9).confirmed.msToConfirm).toBe(1_001);
    expect(confirmed(usage, FREEZE, 0, MAX_USAGE_MS * 3).confirmed.msToConfirm).toBe(MAX_USAGE_MS);
    expect(confirmed(usage, FREEZE, -1, 1_000).confirmed.fieldsCorrected).toBe(0);
    expect(confirmed(usage, FREEZE, MAX_USAGE_COUNT + 5, 1_000).confirmed.fieldsCorrected).toBe(MAX_USAGE_COUNT);
    // Confirm with no keystroke at all, or a clock that went backwards: nought, never negative.
    expect(confirmed(NO_USAGE, FREEZE, 0, 1_000).confirmed.msToConfirm).toBe(0);
    expect(confirmed(typedAt([5_000]), FREEZE, 0, 1_000).confirmed.msToConfirm).toBe(0);
  });
});

describe('a dismissed intent card', () => {
  it('is the top intent card and the ms it was shown, when the intent cards close without Confirm', () => {
    const open = shown(typedAt([0]), FREEZE, 300);
    expect(open.dismissed).toBeNull();
    expect(shown(open.usage, null, 4_800).dismissed).toEqual({ event: 'dismissed', intentId: FREEZE, msShown: 4_500 });
  });

  it('names the intent card that was on top when they closed, shown since the first one opened', () => {
    const first = shown(NO_USAGE, FREEZE, 1_000).usage;
    const second = shown(first, SETTING, 2_000);
    expect(second.dismissed).toBeNull();
    expect(shown(second.usage, null, 3_500).dismissed).toEqual({ event: 'dismissed', intentId: SETTING, msShown: 2_500 });
  });

  it('is recorded once: closed intent cards are not dismissed again', () => {
    const closed = shown(shown(NO_USAGE, FREEZE, 0).usage, null, 100).usage;
    expect(shown(closed, null, 200).dismissed).toBeNull();
    expect(left(closed, 300).dismissed).toBeNull();
  });

  it('is nothing when no intent card was ever shown', () => {
    expect(shown(typedAt([0, 500]), null, 900).dismissed).toBeNull();
  });

  it('is not recorded when an intent card was confirmed before they closed', () => {
    const open = shown(typedAt([0]), FREEZE, 300).usage;
    const done = confirmed(open, FREEZE, 0, 2_000).usage;
    expect(shown(done, null, 9_000).dismissed).toBeNull();
    // Emptying the text after a Confirm closes the intent cards; that is not a dismissal either.
    expect(shown(typed(done, '', 8_000), null, 9_000).dismissed).toBeNull();
  });

  it('is recorded for intent cards still open when a new task is typed after a Confirm, shown from that keystroke', () => {
    const open = shown(typedAt([0]), FREEZE, 300).usage;
    const done = confirmed(open, FREEZE, 0, 2_000).usage;
    const again = typed(done, 'freeze anna', 10_000);
    expect(shown(again, null, 12_000).dismissed).toEqual({ event: 'dismissed', intentId: FREEZE, msShown: 2_000 });
  });

  it('is recorded when staff leave the page with an intent card open', () => {
    const open = shown(typedAt([0]), FREEZE, 1_000).usage;
    expect(left(open, 1_750.4).dismissed).toEqual({ event: 'dismissed', intentId: FREEZE, msShown: 750 });
  });

  it('is at most the longest time counted', () => {
    const open = shown(NO_USAGE, FREEZE, 0).usage;
    expect(left(open, MAX_USAGE_MS + 1).dismissed?.msShown).toBe(MAX_USAGE_MS);
  });
});

describe('recording intent box usage', () => {
  const AT = '2026-08-26T08:00:00.000Z';
  let db: TestDb;
  let scope: TenantScope;

  beforeAll(() => {
    db = createTestDb();
    for (const id of ['ten_usage', 'ten_other']) {
      db.db
        .insert(tenants)
        .values({
          id,
          name: id,
          orgNumber: '556000-0000',
          country: 'SE',
          currency: 'SEK',
          locale: 'sv-SE',
          segment: 'mid',
          planTier: 'growth',
          createdAt: AT,
        })
        .run();
    }
    scope = tenantScope('ten_usage', { db: db.db, actorId: 'usr_frontdesk', actorRole: 'front_desk' });
    tenantsRepo.setSetting(scope, 'flag_intent_box', 'true', AT);
  });

  afterAll(() => db.cleanup());

  function eventsOf(action: string, of: TenantScope = scope) {
    return observabilityRepo.listEvents(of, { action }).map((event) => ({
      tenantId: event.tenantId,
      actorId: event.actorId,
      actorRole: event.actorRole,
      action: event.action,
      subjectType: event.subjectType,
      subjectId: event.subjectId,
      payload: JSON.parse(event.payloadJson) as unknown,
      at: event.at,
    }));
  }

  it('records intent.confirmed with the intent id, ms to confirm, pauses and fields corrected', () => {
    const outcome = recordUsage(scope, {
      role: 'front_desk',
      body: { event: 'confirmed', intentId: FREEZE, msToConfirm: 4_250, pauses: 3, fieldsCorrected: 1 },
      at: AT,
    });
    expect(outcome).toEqual({ ok: true });
    expect(eventsOf('intent.confirmed')).toEqual([
      {
        tenantId: 'ten_usage',
        actorId: 'usr_frontdesk',
        actorRole: 'front_desk',
        action: 'intent.confirmed',
        subjectType: 'intent',
        subjectId: FREEZE,
        payload: { intent_id: FREEZE, ms_to_confirm: 4_250, pauses: 3, fields_corrected: 1 },
        at: AT,
      },
    ]);
  });

  it('records intent.dismissed with the intent id of the top intent card and the ms shown', () => {
    const outcome = recordUsage(scope, { role: 'front_desk', body: { event: 'dismissed', intentId: FREEZE, msShown: 900 }, at: AT });
    expect(outcome).toEqual({ ok: true });
    expect(eventsOf('intent.dismissed')).toEqual([
      {
        tenantId: 'ten_usage',
        actorId: 'usr_frontdesk',
        actorRole: 'front_desk',
        action: 'intent.dismissed',
        subjectType: 'intent',
        subjectId: FREEZE,
        payload: { intent_id: FREEZE, ms_shown: 900 },
        at: AT,
      },
    ]);
  });

  describe('refuses, and records nothing,', () => {
    function refused(role: Role, body: unknown, of: TenantScope = scope) {
      const before = [...eventsOf('intent.confirmed', of), ...eventsOf('intent.dismissed', of)].length;
      const outcome = recordUsage(of, { role, body, at: AT });
      expect([...eventsOf('intent.confirmed', of), ...eventsOf('intent.dismissed', of)]).toHaveLength(before);
      return outcome;
    }
    const good = { event: 'confirmed', intentId: FREEZE, msToConfirm: 100, pauses: 1, fieldsCorrected: 0 };

    it('counts that are not whole numbers within bounds', () => {
      for (const over of [
        { msToConfirm: -1 },
        { msToConfirm: 1.5 },
        { msToConfirm: MAX_USAGE_MS + 1 },
        { msToConfirm: '100' },
        { pauses: MAX_USAGE_COUNT + 1 },
        { pauses: -1 },
        { fieldsCorrected: 0.5 },
        { fieldsCorrected: null },
      ]) {
        expect(refused('front_desk', { ...good, ...over })).toEqual({ ok: false, reason: 'malformed' });
      }
      expect(refused('front_desk', { event: 'dismissed', intentId: FREEZE, msShown: MAX_USAGE_MS + 1 })).toEqual({
        ok: false,
        reason: 'malformed',
      });
      expect(refused('front_desk', { event: 'dismissed', intentId: FREEZE })).toEqual({ ok: false, reason: 'malformed' });
    });

    it('anything that is not one of the two events', () => {
      expect(refused('front_desk', null)).toEqual({ ok: false, reason: 'malformed' });
      expect(refused('front_desk', { ...good, event: 'subscription.frozen' })).toEqual({ ok: false, reason: 'malformed' });
    });

    it('an intent id that is no intent, or one the role may not do', () => {
      expect(refused('front_desk', { ...good, intentId: 'delete-everything' })).toEqual({ ok: false, reason: 'not_for_role' });
      expect(refused('front_desk', { ...good, intentId: SETTING })).toEqual({ ok: false, reason: 'not_for_role' });
      expect(refused('member', good)).toEqual({ ok: false, reason: 'not_for_role' });
    });

    it('a tenant whose intent box is off', () => {
      const other = tenantScope('ten_other', { db: db.db, actorId: 'usr_other', actorRole: 'owner' });
      expect(refused('owner', good, other)).toEqual({ ok: false, reason: 'off' });
    });
  });

  it('writes to the tenant of the scope alone, whatever the body says', () => {
    const other = tenantScope('ten_other', { db: db.db });
    recordUsage(scope, {
      role: 'owner',
      body: { event: 'dismissed', intentId: SETTING, msShown: 5, tenantId: 'ten_other', tenant_id: 'ten_other' },
      at: AT,
    });
    expect(eventsOf('intent.dismissed', other)).toEqual([]);
    expect(eventsOf('intent.dismissed').map((event) => event.payload)).toContainEqual({ intent_id: SETTING, ms_shown: 5 });
  });
});
