// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import Database from 'better-sqlite3';
import { resolve } from 'node:path';
import { expect } from '../evidence';
import { seededToday, withDb } from '../helpers';
import { intentBox, openAs, test } from './intent-box';

// AC19: a tenant that reached its daily ask cap gets no intent box until
// midnight where it is. That it reached the cap today is the `errors` row the
// cap writes, so a page load reads it and draws no box.

const DB_PATH = resolve(process.env.BEEFCAKE_DB ?? 'data/beefcake.db');
const ROW_ID = 'err_e2eib_daily_cap';

function writeCapRow(tenantName: string, day: string): void {
  const tenantId = withDb(
    (db) => (db.prepare('select id from tenants where name = ?').get(tenantName) as { id: string }).id,
  );
  const db = new Database(DB_PATH);
  try {
    db.prepare(
      `insert into errors (id, tenant_id, "where", message, stack, severity, context_json, at)
       values (?, ?, 'intent.daily_cap', 'capped in an e2e test', null, 'warn', ?, ?)`,
    ).run(ROW_ID, tenantId, JSON.stringify({ day, cap: 5000 }), `${day}T08:00:00.000Z`);
  } finally {
    db.close();
  }
}

function removeCapRow(): void {
  const db = new Database(DB_PATH);
  try {
    db.prepare('delete from errors where id = ?').run(ROW_ID);
  } finally {
    db.close();
  }
}

test.describe('The daily ask cap', { tag: ['@intent-box'] }, () => {
  test.setTimeout(90_000);
  test.afterEach(removeCapRow);

  test('a tenant capped today gets no intent box on a page load', { tag: '@edge' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.flag('Puls Träning', true);
    writeCapRow('Puls Träning', seededToday());

    await openAs(page, context, 'front_desk', 'Puls Träning');
    await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(intentBox(page)).toHaveCount(0);
  });

  test('a cap reached on an earlier day does not hide the intent box today', { tag: '@edge' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.flag('Puls Träning', true);
    const yesterday = new Date(`${seededToday()}T00:00:00.000Z`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    writeCapRow('Puls Träning', yesterday.toISOString().slice(0, 10));

    await openAs(page, context, 'front_desk', 'Puls Träning');
    await expect(intentBox(page)).toBeVisible();
  });
});
