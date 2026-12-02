// spec: specs/BCPLA-101-intent-catalogue.md
// seed: tests/e2e/intent-catalogue/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { intentBox, intentCard, openAs, test, typeInIntentBox } from '../intent-box/intent-box';

test.use(recordEvidence);

test.describe('Signposts, view links and Wrong? in the intent box', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-9 Front desk reports a wrong intent card', { tag: ['@BCPLA-101', '@happy'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And Sara Lind is a member of Puls Träning with an active subscription', async () => {
      arrange.member({ name: 'Sara Lind' });
      await arrange.fake({
        answers: [
          {
            text: 'freeze sara lind 2 months injury',
            decide: { on_topic: 0.95, intent: { 'Freeze a subscription': 0.8 }, view: { Members: 0.8 } },
          },
        ],
      });
    });

    await test.step('And the front desk at Puls Träning has the Freeze a subscription intent card open for "freeze sara lind 2 months injury"', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(intentBox(page)).toBeVisible();
      await typeInIntentBox(page, 'freeze sara lind 2 months injury');
      await expect(intentCard(page, 'Freeze a subscription')).toBeVisible();
    });

    await test.step('When the front desk presses "Wrong?" on the intent card', async () => {
      await intentCard(page, 'Freeze a subscription').getByRole('button', { name: 'Wrong?' }).click();
    });

    await test.step('Then the intent card closes', async () => {
      await expect(intentCard(page, 'Freeze a subscription')).toHaveCount(0);
    });

    await test.step('And the intent box says "Thanks, we\'ll look at it."', async () => {
      await expect(page.getByText("Thanks, we'll look at it.")).toBeVisible();
    });
  });
});
