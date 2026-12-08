// spec: specs/BCPLA-101-intent-catalogue.md
// seed: tests/e2e/intent-catalogue/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { intentBox, openAs, test, typeInIntentBox } from '../intent-box/intent-box';

test.use(recordEvidence);

test.describe('Signposts, view links and Wrong? in the intent box', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-10 Front desk reports a wrong view link', { tag: ['@BCPLA-101', '@edge'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
      await arrange.fake({
        answers: [{ text: 'book erik on spinning tomorrow', decide: { on_topic: 0.95, intent: { 'Book a class': 0.8 } } }],
      });
    });

    await test.step('And the front desk at Puls Träning is offered "Open Classes" for "book erik on spinning tomorrow"', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(intentBox(page)).toBeVisible();
      await typeInIntentBox(page, 'book erik on spinning tomorrow');
      await expect(page.getByRole('region', { name: 'View link' }).getByRole('link', { name: 'Open Classes' })).toBeVisible();
    });

    await test.step('When the front desk presses "Wrong?" on the view link', async () => {
      await page.getByRole('region', { name: 'View link' }).getByRole('button', { name: 'Wrong?' }).click();
    });

    await test.step('Then the view link closes', async () => {
      await expect(page.getByRole('region', { name: 'View link' })).toHaveCount(0);
    });

    await test.step('And the intent box says "Thanks, we\'ll look at it."', async () => {
      await expect(page.getByText("Thanks, we'll look at it.")).toBeVisible();
    });
  });
});
