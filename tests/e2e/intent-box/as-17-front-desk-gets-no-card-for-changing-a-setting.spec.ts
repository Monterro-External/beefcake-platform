// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { intentBox, intentCard, openAs, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-17 Front desk gets no card for changing a setting', { tag: ['@negative', '@BCPLA-85'] }, async ({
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

    await test.step('When the front desk types "notice period 60 days" in the intent box', async () => {
      // Waits for the answer to this text, so "no card" is the answer and not a pause.
      await typeInIntentBox(page, 'notice period 60 days');
    });

    await test.step('Then no "Change a setting" card is shown', async () => {
      await expect(intentCard(page, 'Change a setting')).toHaveCount(0);
      // The same as no match: no other intent card stands in for it, and nothing to confirm.
      await expect(page.getByRole('region', { name: 'Intent cards' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
      await expect(intentBox(page)).toHaveValue('notice period 60 days');
    });
  });
});
