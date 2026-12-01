// spec: specs/BCPLA-101-intent-catalogue.md
// seed: tests/e2e/intent-catalogue/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { freezesOf, intentBox, intentCard, openAs, test, typeInIntentBox } from '../intent-box/intent-box';

test.use(recordEvidence);

test.describe('Signposts, view links and Wrong? in the intent box', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-11 Front desk still freezes a subscription when fields are asked in a second step', { tag: ['@BCPLA-101', '@regression', '@smoke'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
      await arrange.fake({
        answers: [
          {
            text: 'freeze sara lind 2 months injury',
            decide: { on_topic: 0.95, intent: { 'Freeze a subscription': 0.8 }, view: { Members: 0.8 } },
          },
        ],
      });
    });

    await test.step('And Sara Lind is a member of Puls Träning with an active subscription and no freezes', async () => {
      const sara = arrange.member({ name: 'Sara Lind' });
      expect(freezesOf(sara.subscriptionId)).toEqual([]);
    });

    await test.step('And the front desk at Puls Träning has typed "freeze sara lind 2 months injury" in the intent box', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(intentBox(page)).toBeVisible();
      await typeInIntentBox(page, 'freeze sara lind 2 months injury');
      await expect(intentCard(page, 'Freeze a subscription')).toBeVisible();
    });

    await test.step('When the front desk confirms the Freeze a subscription intent card', async () => {
      await intentCard(page, 'Freeze a subscription').getByRole('button', { name: 'Confirm', exact: true }).click();
    });

    await test.step("Then the intent card says Sara Lind's subscription is frozen for 2 months", async () => {
      await expect(intentCard(page, 'Freeze a subscription').getByText("Sara Lind's subscription is frozen for 2 months")).toBeVisible();
    });
  });
});
