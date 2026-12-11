import { type APIRequestContext, test } from '@playwright/test';
import { expect } from '../evidence';
import { beefcakeStaff, personaFor, signIn, withDb } from '../helpers';

/**
 * Tenant isolation through the HTTP routes (ADR-0001, BCPLA-124).
 *
 * The routes take the tenant from the session's user record and from nothing
 * in the request. These tests call the routes directly, without a page, as a
 * script or a forged link would, and check every row that comes back against
 * the database.
 */

const PULS = 'Puls Träning';
const NORDIC = 'Nordic Fitness Group';

interface Csv {
  readonly header: string[];
  readonly rows: string[][];
}

function parseCsv(text: string): Csv {
  const [header = '', ...rows] = text.trim().split('\n');
  return { header: header.split(','), rows: rows.map((row) => row.split(',')) };
}

async function exportCsv(request: APIRequestContext, report: string, query = ''): Promise<Csv> {
  const response = await request.get(`/app/reports/export/${report}${query}`);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('text/csv');
  return parseCsv(await response.text());
}

function memberIds(csv: Csv): string[] {
  const column = csv.header.indexOf('member_id');
  expect(column).toBeGreaterThanOrEqual(0);
  return csv.rows.map((row) => row[column] ?? '');
}

function tenantsOf(ids: readonly string[]): Set<string> {
  return withDb((db) => {
    const lookUp = db.prepare('select tenant_id as tenantId from members where id = ?');
    return new Set(ids.map((id) => (lookUp.get(id) as { tenantId: string } | undefined)?.tenantId ?? 'missing'));
  });
}

test.describe('Tenant isolation in the report export', () => {
  test('an owner exports churn and gets only their own gym\'s members', { tag: '@happy' }, async ({ context }) => {
    const owner = personaFor('owner', PULS);
    await signIn(context, owner.userId);

    const csv = await exportCsv(context.request, 'churn', '?days=730');

    expect(csv.rows.length).toBeGreaterThan(0);
    expect(tenantsOf(memberIds(csv))).toEqual(new Set([owner.tenantId]));
  });

  test('two owners exporting the same report get disjoint members', { tag: '@negative' }, async ({ browser }) => {
    const exportAs = async (tenantName: string) => {
      const context = await browser.newContext();
      try {
        const owner = personaFor('owner', tenantName);
        await signIn(context, owner.userId);
        return { owner, ids: memberIds(await exportCsv(context.request, 'churn', '?days=730')) };
      } finally {
        await context.close();
      }
    };

    const puls = await exportAs(PULS);
    const nordic = await exportAs(NORDIC);

    expect(nordic.ids.length).toBeGreaterThan(0);
    expect(tenantsOf(puls.ids)).toEqual(new Set([puls.owner.tenantId]));
    expect(tenantsOf(nordic.ids)).toEqual(new Set([nordic.owner.tenantId]));
    expect(puls.ids.filter((id) => nordic.ids.includes(id))).toEqual([]);
  });

  test('a tenant id in the request is ignored', { tag: '@negative' }, async ({ context }) => {
    const owner = personaFor('owner', PULS);
    const other = personaFor('owner', NORDIC);
    await signIn(context, owner.userId);

    const csv = await exportCsv(
      context.request,
      'churn',
      `?days=730&tenantId=${other.tenantId}&tenant_id=${other.tenantId}`,
    );

    expect(tenantsOf(memberIds(csv))).toEqual(new Set([owner.tenantId]));
  });

  test('front desk may not export reports', { tag: '@negative' }, async ({ context }) => {
    await signIn(context, personaFor('front_desk', PULS).userId);

    const response = await context.request.get('/app/reports/export/churn');

    expect(response.status()).toBe(403);
    expect(await response.json()).toEqual({ error: 'Not allowed to export reports' });
  });

  test('Beefcake staff not impersonating anyone gets no tenant\'s data', { tag: '@error' }, async ({ context }) => {
    await signIn(context, beefcakeStaff().userId);

    const response = await context.request.get('/app/reports/export/members');

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: 'No tenant selected' });
  });

  test('an unknown report is a 404, not another report', { tag: '@error' }, async ({ context }) => {
    await signIn(context, personaFor('owner', PULS).userId);

    const response = await context.request.get('/app/reports/export/all-tenants');

    expect(response.status()).toBe(404);
    expect(await response.json()).toEqual({ error: 'Unknown report: all-tenants' });
  });
});

test.describe('Tenant isolation in the calendar file', () => {
  test('a user who is not a member gets no calendar file', { tag: '@negative' }, async ({ context }) => {
    await signIn(context, personaFor('owner', PULS).userId);

    const response = await context.request.get('/me/calendar', { maxRedirects: 0 });

    expect(response.status()).toBe(403);
    expect(await response.json()).toEqual({ error: 'Not signed in as a member' });
  });
});
