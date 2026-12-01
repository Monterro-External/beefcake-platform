// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { intentBox, intentCard, openAs, settingOf, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-16 A setting outside its allowed range is refused', { tag: ['@error', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    let before: string | null;

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
      before = settingOf('Puls Träning', 'notice_period_days');
    });

    await test.step('And the owner of Puls Träning is on the overview', async () => {
      await openAs(page, context, 'owner', 'Puls Träning');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the owner types "notice period 400 days" in the intent box', async () => {
      await typeInIntentBox(page, 'notice period 400 days');
    });

    const card = intentCard(page, 'Change a setting');

    await test.step('Then the Change a setting card shows the allowed range for the notice period', async () => {
      await expect(card.getByLabel('Setting').locator('option:checked')).toHaveText('Notice period');
      await expect(card.getByLabel('New value')).toHaveValue('400');
      // The words the Settings page answers with for the same value.
      await expect(card.getByText('Must be between 0 and 180.')).toBeVisible();
    });

    await test.step('And the card offers no Confirm', async () => {
      await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
      expect(settingOf('Puls Träning', 'notice_period_days')).toBe(before);
    });
  });
});
