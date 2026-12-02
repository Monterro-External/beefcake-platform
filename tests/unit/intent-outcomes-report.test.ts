/**
 * The daily outcome report for the intent box (BCPLA-105): confirmed, corrected
 * and dismissed intent cards per tenant, intent and site-local day, read from
 * the `intent.confirmed` and `intent.dismissed` events the box records.
 *
 * The events are written through `recordUsage()`, the box's own seam, so the
 * report is tested against the event contract as it is recorded.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordUsage } from '@/app/(tenant)/app/_intent/usage';
import * as observabilityRepo from '@/db/repositories/observability';
import { adminScope, tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { sites, tenants, users } from '@/db/schema';
import { type PlainDate, assertPlainDate } from '@/domain/dates';
import { allIntentOutcomesByDay, intentOutcomesByDay } from '@/export/reports';
import type { Role } from '@/lib/session';
import { type TestDb, createTestDb } from '../helpers/test-db';

const AT = '2026-11-01T08:00:00.000Z';
const FREEZE = 'freeze-subscription';
const SETTING = 'change-setting';

/** A Finnish tenant with a site in Stockholm and one in Helsinki, and a Swedish one. */
const NORDIC = 'ten_nordic';
const OTHER = 'ten_other';

interface Staff {
  readonly tenantId: string;
  readonly userId: string;
  readonly role: Role;
}

const HELSINKI_DESK: Staff = { tenantId: NORDIC, userId: 'usr_helsinki', role: 'front_desk' };
const STOCKHOLM_DESK: Staff = { tenantId: NORDIC, userId: 'usr_stockholm', role: 'front_desk' };
/** An owner with no home site: the tenant's country gives the timezone. */
const NORDIC_OWNER: Staff = { tenantId: NORDIC, userId: 'usr_owner', role: 'owner' };
const OTHER_DESK: Staff = { tenantId: OTHER, userId: 'usr_other', role: 'front_desk' };

let db: TestDb;

beforeEach(() => {
  db = createTestDb();
  const tenant = (id: string, country: 'SE' | 'FI') => ({
    id,
    name: id,
    orgNumber: '556000-0000',
    country,
    currency: country === 'FI' ? ('EUR' as const) : ('SEK' as const),
    locale: country === 'FI' ? ('fi-FI' as const) : ('sv-SE' as const),
    segment: 'key_account' as const,
    planTier: 'enterprise' as const,
    createdAt: AT,
  });
  db.db.insert(tenants).values([tenant(NORDIC, 'FI'), tenant(OTHER, 'SE')]).run();

  const site = (id: string, tenantId: string, timezone: 'Europe/Stockholm' | 'Europe/Helsinki') => ({
    id,
    tenantId,
    name: id,
    timezone,
    addressLine: 'Gatan 1',
    city: 'Stad',
    accessProvider: 'access-provider-a' as const,
    openedOn: '2020-01-01',
  });
  db.db
    .insert(sites)
    .values([
      site('sit_helsinki', NORDIC, 'Europe/Helsinki'),
      site('sit_stockholm', NORDIC, 'Europe/Stockholm'),
      site('sit_other', OTHER, 'Europe/Stockholm'),
    ])
    .run();

  const user = (staff: Staff, siteId: string | null) => ({
    id: staff.userId,
    tenantId: staff.tenantId,
    siteId,
    email: `${staff.userId}@example.test`,
    name: staff.userId,
    role: staff.role,
    createdAt: AT,
  });
  db.db
    .insert(users)
    .values([
      user(HELSINKI_DESK, 'sit_helsinki'),
      user(STOCKHOLM_DESK, 'sit_stockholm'),
      user(NORDIC_OWNER, null),
      user(OTHER_DESK, 'sit_other'),
    ])
    .run();

  for (const id of [NORDIC, OTHER]) {
    tenantsRepo.setSetting(tenantScope(id, { db: db.db }), 'flag_intent_box', 'true', AT);
  }
});

afterEach(() => db.cleanup());

function scopeOf(staff: Staff) {
  return tenantScope(staff.tenantId, { db: db.db, actorId: staff.userId, actorRole: staff.role });
}

function confirmedBy(staff: Staff, intentId: string, fieldsCorrected: number, at: string): void {
  const outcome = recordUsage(scopeOf(staff), {
    role: staff.role,
    body: { event: 'confirmed', intentId, msToConfirm: 4_000, pauses: 2, fieldsCorrected },
    at,
  });
  expect(outcome).toEqual({ ok: true });
}

function dismissedBy(staff: Staff, intentId: string, at: string): void {
  const outcome = recordUsage(scopeOf(staff), {
    role: staff.role,
    body: { event: 'dismissed', intentId, msShown: 3_000 },
    at,
  });
  expect(outcome).toEqual({ ok: true });
}

function reportFor(tenantId: string, since: string) {
  return intentOutcomesByDay(tenantScope(tenantId, { db: db.db }), assertPlainDate(since));
}

function day(value: string): PlainDate {
  return assertPlainDate(value);
}

describe('the intent outcome report', () => {
  it('counts confirmed, corrected and dismissed intent cards per intent and day, with the share of each', () => {
    confirmedBy(HELSINKI_DESK, FREEZE, 0, '2026-11-10T09:00:00.000Z');
    confirmedBy(HELSINKI_DESK, FREEZE, 0, '2026-11-10T10:00:00.000Z');
    confirmedBy(HELSINKI_DESK, FREEZE, 2, '2026-11-10T11:00:00.000Z');
    dismissedBy(HELSINKI_DESK, FREEZE, '2026-11-10T12:00:00.000Z');
    confirmedBy(NORDIC_OWNER, SETTING, 1, '2026-11-10T13:00:00.000Z');

    expect(reportFor(NORDIC, '2026-11-01')).toEqual([
      {
        tenantId: NORDIC,
        day: day('2026-11-10'),
        intentId: SETTING,
        cards: 1,
        confirmed: 0,
        corrected: 1,
        dismissed: 0,
        confirmedShare: 0,
        correctedShare: 1,
        dismissedShare: 0,
        fieldsCorrected: 1,
      },
      {
        tenantId: NORDIC,
        day: day('2026-11-10'),
        intentId: FREEZE,
        cards: 4,
        confirmed: 2,
        corrected: 1,
        dismissed: 1,
        confirmedShare: 0.5,
        correctedShare: 0.25,
        dismissedShare: 0.25,
        fieldsCorrected: 2,
      },
    ]);
  });

  it('counts a card confirmed after a field was corrected by hand as corrected, never as confirmed', () => {
    confirmedBy(HELSINKI_DESK, FREEZE, 3, '2026-11-12T09:00:00.000Z');

    expect(reportFor(NORDIC, '2026-11-01')).toEqual([
      expect.objectContaining({ intentId: FREEZE, cards: 1, confirmed: 0, corrected: 1, fieldsCorrected: 3 }),
    ]);
  });

  it('adds up the fields corrected by hand over every corrected card of the day', () => {
    confirmedBy(HELSINKI_DESK, FREEZE, 1, '2026-11-12T09:00:00.000Z');
    confirmedBy(HELSINKI_DESK, FREEZE, 2, '2026-11-12T10:00:00.000Z');
    confirmedBy(HELSINKI_DESK, FREEZE, 0, '2026-11-12T11:00:00.000Z');

    expect(reportFor(NORDIC, '2026-11-01')).toEqual([
      expect.objectContaining({ intentId: FREEZE, confirmed: 1, corrected: 2, fieldsCorrected: 3 }),
    ]);
  });

  it("counts an intent card on its day in the staff user's site timezone", () => {
    // 22:30 UTC on 30 November is 00:30 on 1 December in Helsinki, 23:30 on 30 November in Stockholm.
    dismissedBy(HELSINKI_DESK, FREEZE, '2026-11-30T22:30:00.000Z');
    dismissedBy(STOCKHOLM_DESK, FREEZE, '2026-11-30T22:30:00.000Z');
    // A minute before Helsinki midnight is still 30 November there.
    dismissedBy(HELSINKI_DESK, FREEZE, '2026-11-30T21:59:00.000Z');

    const rows = reportFor(NORDIC, '2026-11-01');
    expect(rows.map((row) => [row.day, row.dismissed])).toEqual([
      ['2026-11-30', 2],
      ['2026-12-01', 1],
    ]);
  });

  it("counts a staff user with no home site on the day in the tenant's country", () => {
    // The Finnish tenant's owner: 22:30 UTC on 30 November is 1 December in Finland.
    confirmedBy(NORDIC_OWNER, SETTING, 0, '2026-11-30T22:30:00.000Z');

    expect(reportFor(NORDIC, '2026-11-01')).toEqual([
      expect.objectContaining({ day: day('2026-12-01'), intentId: SETTING, confirmed: 1 }),
    ]);
  });

  it("starts on the first site-local day of --since, in each staff user's own site timezone", () => {
    dismissedBy(HELSINKI_DESK, FREEZE, '2026-11-30T22:30:00.000Z'); // 1 December in Helsinki
    dismissedBy(STOCKHOLM_DESK, FREEZE, '2026-11-30T22:30:00.000Z'); // 30 November in Stockholm

    expect(reportFor(NORDIC, '2026-12-01')).toEqual([
      expect.objectContaining({ day: day('2026-12-01'), dismissed: 1, cards: 1 }),
    ]);
  });

  it('reads the intent box usage events only', () => {
    observabilityRepo.recordEvent(scopeOf(HELSINKI_DESK), {
      action: 'settings.changed',
      subjectType: 'intent',
      subjectId: FREEZE,
      payload: { intent_id: FREEZE, fields_corrected: 0 },
      at: '2026-11-10T09:00:00.000Z',
    });

    expect(reportFor(NORDIC, '2026-11-01')).toEqual([]);
  });

  it("never counts one tenant's intent cards for another", () => {
    confirmedBy(HELSINKI_DESK, FREEZE, 0, '2026-11-10T09:00:00.000Z');
    confirmedBy(OTHER_DESK, FREEZE, 1, '2026-11-10T09:00:00.000Z');
    dismissedBy(OTHER_DESK, FREEZE, '2026-11-10T10:00:00.000Z');

    expect(reportFor(NORDIC, '2026-11-01')).toEqual([
      expect.objectContaining({ tenantId: NORDIC, intentId: FREEZE, cards: 1, confirmed: 1, corrected: 0, dismissed: 0 }),
    ]);
    expect(reportFor(OTHER, '2026-11-01')).toEqual([
      expect.objectContaining({ tenantId: OTHER, intentId: FREEZE, cards: 2, confirmed: 0, corrected: 1, dismissed: 1 }),
    ]);
  });

  it('reads every tenant, each counted apart, with an admin scope', () => {
    confirmedBy(HELSINKI_DESK, FREEZE, 0, '2026-11-10T09:00:00.000Z');
    dismissedBy(OTHER_DESK, FREEZE, '2026-11-10T10:00:00.000Z');

    const rows = allIntentOutcomesByDay(adminScope({ db: db.db }), day('2026-11-01'));
    expect(rows.map((row) => [row.tenantId, row.day, row.intentId, row.confirmed, row.dismissed])).toEqual([
      [NORDIC, '2026-11-10', FREEZE, 1, 0],
      [OTHER, '2026-11-10', FREEZE, 0, 1],
    ]);
  });

  it('is empty for a tenant with no intent cards', () => {
    expect(reportFor(NORDIC, '2026-11-01')).toEqual([]);
  });
});
