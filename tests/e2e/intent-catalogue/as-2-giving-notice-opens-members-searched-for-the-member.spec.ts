// spec: specs/BCPLA-101-intent-catalogue.md
// seed: tests/e2e/intent-catalogue/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { intentCards, openAs, test, typeInIntentBox } from '../intent-box/intent-box';

test.use(recordEvidence);

test.describe('Signposts, view links and Wrong? in the intent box', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-2 Giving notice opens Members searched for the member', { tag: ['@BCPLA-101', '@happy'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And Sara Lind is a member of Puls Träning', async () => {
      arrange.member({ name: 'Sara Lind' });
    });

    await test.step('And the intent engine takes "säg upp sara linds medlemskap" for the signpost Give notice on a subscription', async () => {
      await arrange.fake({
        answers: [
          {
            text: 'säg upp sara linds medlemskap',
            decide: { on_topic: 0.95, intent: { 'Give notice on a subscription': 0.8 } },
          },
        ],
      });
    });

    await test.step('And the front desk at Puls Träning has typed "säg upp sara linds medlemskap" in the intent box', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await typeInIntentBox(page, 'säg upp sara linds medlemskap');
      await expect(intentCards(page)).toHaveCount(0);
      await expect(page.getByRole('region', { name: 'View link' }).getByRole('link', { name: 'Open Members' })).toBeVisible();
    });

    await test.step('When the front desk opens "Open Members"', async () => {
      await page.getByRole('link', { name: 'Open Members' }).click();
    });

    await test.step('Then the Members list shows Sara Lind', async () => {
      await expect(page).toHaveURL(/\/app\/members\?q=sara\+lind/);
      await expect(page.getByRole('link', { name: 'Sara Lind', exact: true })).toBeVisible();
    });
  });
});
