// spec: specs/BCPLA-101-intent-catalogue.md
// seed: tests/e2e/intent-catalogue/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { intentBox, intentCard, openAs, test, typeInIntentBox } from '../intent-box/intent-box';

test.use(recordEvidence);

test.describe('Signposts, view links and Wrong? in the intent box', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-8 An intent card is shown without a view link', { tag: ['@BCPLA-101', '@edge'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And Sara Lind is a member of Puls Träning with an active subscription', async () => {
      arrange.member({ name: 'Sara Lind' });
    });

    await test.step('And the intent engine takes "freeze sara lind 2 months injury" for Freeze a subscription and the view Members', async () => {
      await arrange.fake({
        answers: [
          {
            text: 'freeze sara lind 2 months injury',
            decide: { on_topic: 0.95, intent: { 'Freeze a subscription': 0.8 }, view: { Members: 0.8 } },
          },
        ],
      });
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "freeze sara lind 2 months injury" in the intent box', async () => {
      await typeInIntentBox(page, 'freeze sara lind 2 months injury');
    });

    await test.step('Then the Freeze a subscription intent card is shown', async () => {
      await expect(intentCard(page, 'Freeze a subscription')).toBeVisible();
    });

    await test.step('And no view link is shown', async () => {
      await expect(page.getByRole('region', { name: 'View link' })).toHaveCount(0);
    });
  });
});
