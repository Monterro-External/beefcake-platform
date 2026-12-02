// spec: specs/BCPLA-101-intent-catalogue.md
// seed: tests/e2e/intent-catalogue/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { intentBox, openAs, test, typeInIntentBox } from '../intent-box/intent-box';

test.use(recordEvidence);

test.describe('Signposts, view links and Wrong? in the intent box', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-4 The owner opens Payments from the intent box', { tag: ['@BCPLA-101', '@happy', '@smoke'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And the intent engine takes "visa betalningar" for the view Payments', async () => {
      await arrange.fake({
        answers: [
          { text: 'visa betalningar', decide: { on_topic: 0.95, intent: { 'Something else': 0.8 }, view: { Payments: 0.8 } } },
        ],
      });
    });

    await test.step('And the owner of Puls Träning is on the overview', async () => {
      await openAs(page, context, 'owner', 'Puls Träning');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the owner types "visa betalningar" in the intent box and presses Enter', async () => {
      await typeInIntentBox(page, 'visa betalningar');
      await expect(page.getByRole('region', { name: 'View link' }).getByRole('link', { name: 'Open Payments' })).toBeVisible();
      await intentBox(page).press('Enter');
    });

    await test.step('Then Payments opens', async () => {
      await expect(page).toHaveURL(/\/app\/payments/);
      await expect(page.getByRole('heading', { name: 'Payments', exact: true })).toBeVisible();
    });
  });
});
