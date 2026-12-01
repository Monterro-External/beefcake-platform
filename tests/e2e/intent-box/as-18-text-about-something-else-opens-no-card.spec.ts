// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { intentBox, openAs, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-18 Text about something else opens no card', { tag: ['@negative', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "order pizza for the office" in the intent box', async () => {
      // Waits for the intent engine's answer to this text, so "no card" is the answer and not a pause.
      await typeInIntentBox(page, 'order pizza for the office');
    });

    await test.step('Then no intent card is shown', async () => {
      await expect(page.getByRole('region', { name: 'Intent cards' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
      // The box itself stays: off-topic text is not an outage.
      await expect(intentBox(page)).toHaveValue('order pizza for the office');
    });
  });
});
