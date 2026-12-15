/**
 * The session resolves the site and member on a user record through the
 * user's own tenant scope (BCPLA-124). Before, they were read by id alone, so
 * a user record pointing at another tenant's site or member showed that
 * tenant's row on every page.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { members, sites, tenants } from '@/db/schema';
import { ownRecords } from '@/lib/session';
import { createTestDb, type TestDb } from '../helpers/test-db';

let testDb: TestDb;

const NOW = '2026-08-26T08:00:00.000Z';

beforeAll(() => {
  testDb = createTestDb();
  const db = testDb.db;

  db.insert(tenants)
    .values([
      {
        id: 'ten_a',
        name: 'Alfa Gym',
        orgNumber: '556000-0001',
        country: 'SE',
        currency: 'SEK',
        locale: 'sv-SE',
        segment: 'long_tail',
        planTier: 'starter',
        status: 'active',
        createdAt: NOW,
      },
      {
        id: 'ten_b',
        name: 'Beta Trening',
        orgNumber: '996000-0002',
        country: 'NO',
        currency: 'NOK',
        locale: 'nb-NO',
        segment: 'mid',
        planTier: 'growth',
        status: 'active',
        createdAt: NOW,
      },
    ])
    .run();

  db.insert(sites)
    .values([
      {
        id: 'sit_a',
        tenantId: 'ten_a',
        name: 'Alfa Centrum',
        timezone: 'Europe/Stockholm',
        addressLine: 'Kungsgatan 1',
        city: 'Stockholm',
        accessProvider: 'access-provider-a',
        openedOn: '2020-01-01',
      },
      {
        id: 'sit_b',
        tenantId: 'ten_b',
        name: 'Beta Sentrum',
        timezone: 'Europe/Oslo',
        addressLine: 'Karl Johans gate 1',
        city: 'Oslo',
        accessProvider: 'access-provider-b',
        openedOn: '2021-01-01',
      },
    ])
    .run();

  db.insert(members)
    .values([
      {
        id: 'mem_a1',
        tenantId: 'ten_a',
        homeSiteId: 'sit_a',
        name: 'Anna Andersson',
        email: 'anna@example.se',
        phone: '+46701000001',
        status: 'active',
        cardId: 'card_a1',
        birthYear: 1988,
        joinedOn: '2024-03-01',
        createdAt: NOW,
      },
      {
        id: 'mem_b1',
        tenantId: 'ten_b',
        homeSiteId: 'sit_b',
        name: 'Bjørn Berg',
        email: 'bjorn@example.no',
        phone: '+4790000001',
        status: 'active',
        cardId: 'card_b1',
        birthYear: 1990,
        joinedOn: '2024-05-01',
        createdAt: NOW,
      },
    ])
    .run();
});

afterAll(() => testDb.cleanup());

describe('the own records of a user', () => {
  it('are the tenant, site and member of the user’s own tenant', () => {
    const own = ownRecords({ tenantId: 'ten_a', siteId: 'sit_a', memberId: 'mem_a1' }, testDb.db);
    expect(own.tenant?.id).toBe('ten_a');
    expect(own.site?.id).toBe('sit_a');
    expect(own.member?.id).toBe('mem_a1');
  });

  it('leave out a site that belongs to another tenant', () => {
    const own = ownRecords({ tenantId: 'ten_a', siteId: 'sit_b', memberId: null }, testDb.db);
    expect(own.tenant?.id).toBe('ten_a');
    expect(own.site).toBeNull();
  });

  it('leave out a member that belongs to another tenant', () => {
    const own = ownRecords({ tenantId: 'ten_a', siteId: null, memberId: 'mem_b1' }, testDb.db);
    expect(own.tenant?.id).toBe('ten_a');
    expect(own.member).toBeNull();
  });

  it('are all empty for staff, who have no tenant', () => {
    const own = ownRecords({ tenantId: null, siteId: 'sit_a', memberId: 'mem_a1' }, testDb.db);
    expect(own).toEqual({ tenant: null, site: null, member: null });
  });
});
