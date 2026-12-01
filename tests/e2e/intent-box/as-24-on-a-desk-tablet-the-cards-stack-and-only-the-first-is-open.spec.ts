// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { cardSlots, expectStackedInOneColumn, intentBox, intentCards, openAs, test, titleRows, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-24 On a desk tablet the cards stack and only the first is open', { tag: ['@edge', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
      // The text is about more than one task: every intent the front desk may do that is named here gets a card.
      await arrange.fake({
        answers: [
          {
            text: 'freeze sara',
            decide: {
              on_topic: 0.95,
              intent: { 'Freeze a subscription': 0.6, 'Find a member': 0.5, "Show a member's subscription": 0.45 },
            },
          },
        ],
      });
    });

    await test.step('And the front desk at Puls Träning is on the overview on a screen 800 px wide', async () => {
      // recordEvidence fixes the viewport at 1280 px; the desk tablet is narrower.
      await page.setViewportSize({ width: 800, height: 720 });
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "freeze sara" in the intent box', async () => {
      await typeInIntentBox(page, 'freeze sara');
    });

    await test.step('Then the intent cards are stacked in one column', async () => {
      await expect(intentCards(page).first()).toBeVisible();
      // Three intent cards, so there is something to stack: one card alone would pass every check below.
      await expect(cardSlots(page)).toHaveCount(3);
      await expectStackedInOneColumn(page);
    });

    await test.step('And only the first card is open', async () => {
      await expect(intentCards(page)).toHaveCount(1);
      await expect(intentCards(page).first()).toHaveAccessibleName('Freeze a subscription');
      await expect(cardSlots(page).first().getByRole('group')).toBeVisible();
      // Every other card is a title row, closed until it is tapped.
      await expect(titleRows(page)).toHaveText([/Find a member/, /Show a member's subscription/]);
    });
  });
});
