// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { personaFor, withDb } from '../helpers';
import { intentBox, intentCard, intentCards, onTopic, openAs, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

/** How many of the tenant's members the Members list finds for "anna": in the name, email, phone or card id. */
function membersMatchingAnna(tenantId: string): { total: number; first: string[] } {
  return withDb((db) => {
    const where = `tenant_id = ? and (lower(name) like '%anna%' or lower(email) like '%anna%'
      or phone like '%anna%' or lower(coalesce(card_id, '')) like '%anna%')`;
    const total = (db.prepare(`select count(*) as n from members where ${where}`).get(tenantId) as { n: number }).n;
    const first = (
      db.prepare(`select name from members where ${where} order by name limit 10`).all(tenantId) as { name: string }[]
    ).map((row) => row.name);
    return { total, first };
  });
}

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-13 Show all in Members opens the Members list with the same search', { tag: ['@happy', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    const tenantId = personaFor('front_desk', 'Nordic Fitness Group').tenantId;
    const annas = membersMatchingAnna(tenantId);

    await test.step('Given the intent box is on for Nordic Fitness Group', async () => {
      // A key account: its flag is set here, as its CSM would, and put back afterwards.
      arrange.flag('Nordic Fitness Group', true);
    });

    await test.step('And more than 10 members of Nordic Fitness Group are called Anna', async () => {
      expect(annas.total).toBeGreaterThan(10);
      expect(annas.first).toHaveLength(10);
    });

    await test.step('And the front desk at Nordic Fitness Group is on the overview', async () => {
      // The fake engine's on-topic check is word overlap, and "find anna" shares no word with it.
      await arrange.fake(onTopic('find anna'));
      await openAs(page, context, 'front_desk', 'Nordic Fitness Group');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "find anna" in the intent box', async () => {
      await typeInIntentBox(page, 'find anna');
    });

    const card = intentCard(page, 'Find a member');

    await test.step('Then the Find a member card lists 10 members and the total that match', async () => {
      await expect(intentCards(page).first()).toHaveAccessibleName('Find a member');
      await expect(card.getByRole('listitem')).toHaveCount(10);
      await expect(card.getByRole('listitem').getByRole('link')).toHaveText(annas.first);
      await expect(card.getByText(`${annas.total} members match "anna". The first 10:`)).toBeVisible();
    });

    await test.step('When the front desk chooses "Show all in Members"', async () => {
      await card.getByRole('link', { name: 'Show all in Members', exact: true }).click();
    });

    await test.step('Then the Members list is shown with "anna" in its search', async () => {
      await expect(page).toHaveURL(/\/app\/members\?q=anna$/);
      await expect(page.getByRole('heading', { level: 1, name: 'Members', exact: true })).toBeVisible();
      await expect(page.getByRole('textbox', { name: 'Search members' })).toHaveValue('anna');
      // The same search: the list counts what the card counted, and starts with the same member.
      await expect(page.getByText(`${annas.total} matching`)).toBeVisible();
      await expect(page.locator('tbody tr').first().getByRole('link')).toHaveText(annas.first[0] as string);
      await expect(page.getByRole('region', { name: 'Intent cards' })).toHaveCount(0);
    });
  });
});
