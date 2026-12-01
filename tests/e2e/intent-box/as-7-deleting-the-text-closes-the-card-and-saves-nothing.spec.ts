// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import {
  type ArrangedMember,
  expectAnswered,
  freezesOf,
  freezesTable,
  intentBox,
  intentCard,
  openAs,
  test,
  typeInIntentBox,
} from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-7 Deleting the text closes the card and saves nothing', { tag: ['@negative', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    let sara: ArrangedMember;

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And Sara Lind is a member of Puls Träning with an active subscription and no freezes', async () => {
      sara = arrange.member({ name: 'Sara Lind' });
      expect(freezesOf(sara.subscriptionId)).toEqual([]);
    });

    await test.step('And the front desk at Puls Träning has typed "freeze sara lind 2 months injury" in the intent box', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await typeInIntentBox(page, 'freeze sara lind 2 months injury');
      // The card is complete: one press of Confirm would have frozen the subscription.
      const card = intentCard(page, 'Freeze a subscription');
      await expect(card.getByLabel('Member')).toHaveValue('Sara Lind');
      await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toBeEnabled();
    });

    await test.step('When the front desk deletes all the text in the intent box', async () => {
      await intentBox(page).press('ControlOrMeta+a');
      await intentBox(page).press('Backspace');
      await expect(intentBox(page)).toHaveValue('');
    });

    await test.step('Then no intent card is shown', async () => {
      await expectAnswered(page);
      await expect(page.getByRole('region', { name: 'Intent cards' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
    });

    await test.step("And Sara Lind's member page shows no freeze", async () => {
      // Leaving the page with nothing confirmed saves nothing either.
      await page.goto(`/app/members/${sara.memberId}`);
      await expect(page.getByRole('heading', { name: 'Sara Lind', exact: true })).toBeVisible();
      await expect(freezesTable(page).getByText('Never frozen')).toBeVisible();
      expect(freezesOf(sara.subscriptionId)).toEqual([]);
    });
  });
});
