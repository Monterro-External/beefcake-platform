// spec: specs/BCPLA-101-intent-catalogue.md
// seed: tests/e2e/intent-catalogue/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { intentBox, intentCards, openAs, test, typeInIntentBox } from '../intent-box/intent-box';

test.use(recordEvidence);

test.describe('Signposts, view links and Wrong? in the intent box', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-1 Booking a class offers Classes instead of an intent card', { tag: ['@BCPLA-101', '@happy', '@smoke'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And the intent engine takes "book erik on spinning tomorrow" for the signpost Book a class', async () => {
      await arrange.fake({
        answers: [{ text: 'book erik on spinning tomorrow', decide: { on_topic: 0.95, intent: { 'Book a class': 0.8 } } }],
      });
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "book erik on spinning tomorrow" in the intent box', async () => {
      await typeInIntentBox(page, 'book erik on spinning tomorrow');
    });

    await test.step('Then no intent card is shown', async () => {
      await expect(intentCards(page)).toHaveCount(0);
      await expect(page.getByRole('region', { name: 'Intent cards' })).toHaveCount(0);
    });

    await test.step('And the intent box offers "Open Classes"', async () => {
      const viewLink = page.getByRole('region', { name: 'View link' });
      await expect(viewLink.getByRole('heading', { name: 'Classes', exact: true })).toBeVisible();
      await expect(viewLink.getByRole('link', { name: 'Open Classes' })).toHaveAttribute('href', '/app/classes');
      await expect(viewLink.getByRole('button', { name: 'Wrong?' })).toBeVisible();
    });
  });
});
