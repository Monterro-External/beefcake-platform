// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { seededToday } from '../helpers';
import { type ArrangedMember, freezesOf, freezesTable, intentBox, navItems, openAs, test } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-26 With the intent box on, freezing from the member page works as before', { tag: ['@regression', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    const today = seededToday();
    let sara: ArrangedMember;

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And Sara Lind is a member of Puls Träning with an active subscription and no freezes', async () => {
      sara = arrange.member({ name: 'Sara Lind' });
    });

    await test.step("And the front desk at Puls Träning is on Sara Lind's member page", async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning', `/app/members/${sara.memberId}`);
      await expect(page.getByRole('heading', { name: 'Sara Lind', exact: true })).toBeVisible();
      await expect(freezesTable(page).getByText('Never frozen')).toBeVisible();
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step("When the front desk freezes Sara Lind's subscription for 2 months from the actions panel", async () => {
      // "Months" is also in the plan select's options ("12 months"), so match the label's start.
      await page.getByLabel(/^Months/).selectOption('2');
      await page.getByRole('button', { name: 'Freeze membership', exact: true }).click();
      await expect(page.getByText(new RegExp(`^Frozen from ${today} to `))).toBeVisible();
    });

    await test.step("Then Sara Lind's member page shows the freeze", async () => {
      const row = freezesTable(page).locator('tbody tr');
      await expect(row).toHaveCount(1);
      await expect(row.getByRole('cell').nth(2)).toHaveText('2');
      expect(freezesOf(sara.subscriptionId)).toMatchObject([{ startsOn: today, months: 2 }]);
    });

    await test.step('And the nav shows Overview, Members, Classes and Access, as it does for front desk today', async () => {
      expect(await navItems(page)).toEqual(['Overview', 'Members', 'Classes', 'Access']);
    });
  });
});
