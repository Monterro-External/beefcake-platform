// Feature: features/dunning-search.md (dunning-search, dunning-clear, dunning-continue, front desk refused).
// Read-only: searching and filtering change nothing.
import { expect, test } from '@playwright/test';
import {
  dunningCard,
  dunningCardMemberIds,
  dunningCountLine,
  memberInOpenDunning,
  openOverview,
  paymentsDunningHeading,
  searchDunning,
} from '../../../../tests/e2e/dunning-search-filters/dunning-search-filters';
import { withDb } from '../../../../tests/e2e/helpers';

const TENANT = 'Puls Träning';

test('staff search "In dunning now", carry it to Payments, and the front desk cannot', async ({ page, context }, testInfo) => {
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  const member = memberInOpenDunning(TENANT);
  const charges = withDb((db) =>
    db
      .prepare(`select id, status, failure_code as failureCode, attempted_at as attemptedAt from charges
                 where member_id = ? and status in ('retrying', 'abandoned') order by attempted_at desc`)
      .all(member.memberId),
  );
  await testInfo.attach('db-charges.json', { body: JSON.stringify({ member, charges }, null, 2), contentType: 'application/json' });

  await test.step('dunning-search: the front desk finds the member by email', async () => {
    await openOverview(page, context, 'front_desk', TENANT);
    await expect(dunningCard(page)).toBeVisible();
    const before = await dunningCardMemberIds(page);
    await shot('1-card-before');
    await searchDunning(page, member.email);
    await expect.poll(() => dunningCardMemberIds(page)).toEqual(Array(member.charges).fill(member.memberId));
    const word = member.charges === 1 ? 'charge' : 'charges';
    await expect(dunningCountLine(page)).toHaveText(`${member.charges} matching ${word} · 1 member`);
    await shot('2-card-searched');

    // dunning-clear: the card offers "Clear search and filters" when nothing
    // matches, so search for nobody, then use that control.
    await searchDunning(page, 'zz-not-a-member');
    await expect(dunningCard(page).getByText('No one matching "zz-not-a-member" is in dunning now.')).toBeVisible();
    await dunningCard(page).getByRole('link', { name: 'Clear search and filters', exact: true }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(dunningCountLine(page)).toHaveCount(0);
    await expect.poll(() => dunningCardMemberIds(page)).toEqual(before);
    await expect(dunningCard(page).getByRole('searchbox', { name: 'Search members in dunning' })).toHaveValue('');
    await shot('3-card-cleared');
  });

  await test.step('dunning-continue: the owner carries the search to Payments', async () => {
    await openOverview(page, context, 'owner', TENANT);
    await searchDunning(page, member.email);
    await dunningCard(page).getByRole('link', { name: 'See all on Payments', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/payments\?.*q=/);
    await expect(paymentsDunningHeading(page)).toHaveText(/^In dunning \(.+ matching · 1 member\)$/);
    await shot('4-payments-searched');
  });

  await test.step('the front desk cannot reach Payments', async () => {
    await openOverview(page, context, 'front_desk', TENANT);
    await expect(page.getByRole('link', { name: 'Payments', exact: true })).toHaveCount(0);
    await page.goto('/app/payments');
    await expect(page.getByText('Not available to your role')).toBeVisible();
    await shot('5-payments-refused');
  });
});
