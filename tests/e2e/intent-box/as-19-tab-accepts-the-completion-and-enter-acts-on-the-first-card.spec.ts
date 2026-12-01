// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { expectAnswered, intentBox, intentCard, intentCards, openAs, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-19 Tab accepts the completion and Enter acts on the first card', { tag: ['@happy', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "freeze a sub" in the intent box', async () => {
      await typeInIntentBox(page, 'freeze a sub');
    });

    // The completion sits over the box, after the typed text.
    const completion = page.getByText('scription', { exact: true });

    await test.step('Then the intent box shows the rest of "Freeze a subscription" as greyed text', async () => {
      await expect(completion).toBeVisible();
      await expect(completion).toHaveClass(/text-ink-muted/);
      await expect(intentBox(page)).toHaveValue('freeze a sub');
    });

    await test.step('When the front desk presses Tab', async () => {
      await intentBox(page).press('Tab');
    });

    await test.step('Then the intent box reads "freeze a subscription"', async () => {
      await expect(intentBox(page)).toHaveValue('freeze a subscription');
      // Tab accepted the completion: the cursor is still in the box and nothing is left to complete.
      await expect(intentBox(page)).toBeFocused();
      await expect(completion).toHaveCount(0);
    });

    await test.step('When the front desk presses Enter', async () => {
      await page.keyboard.press('Enter');
    });

    await test.step('Then the cursor is in the first field of the Freeze a subscription card', async () => {
      await expectAnswered(page);
      await expect(intentCards(page).first()).toHaveAccessibleName('Freeze a subscription');
      // The text names no member, so that row has nothing to type in yet: the first field is the start date.
      await expect(intentCard(page, 'Freeze a subscription').getByLabel('Start date')).toBeFocused();
    });
  });
});
