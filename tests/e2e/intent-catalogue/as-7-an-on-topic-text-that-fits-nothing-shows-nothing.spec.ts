// spec: specs/BCPLA-101-intent-catalogue.md
// seed: tests/e2e/intent-catalogue/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { intentBox, openAs, test, typeInIntentBox } from '../intent-box/intent-box';

test.use(recordEvidence);

test.describe('Signposts, view links and Wrong? in the intent box', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-7 An on-topic text that fits nothing shows nothing', { tag: ['@BCPLA-101', '@negative'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And the intent engine takes "flytta alla pass till nästa vecka" for Something else and no view', async () => {
      await arrange.fake({
        answers: [
          {
            text: 'flytta alla pass till nästa vecka',
            decide: { on_topic: 0.95, intent: { 'Something else': 0.8 }, view: { 'No page': 0.8 } },
          },
        ],
      });
    });

    await test.step('And the owner of Puls Träning is on the overview', async () => {
      await openAs(page, context, 'owner', 'Puls Träning');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the owner types "flytta alla pass till nästa vecka" in the intent box', async () => {
      await typeInIntentBox(page, 'flytta alla pass till nästa vecka');
    });

    await test.step('Then no intent card is shown', async () => {
      await expect(page.getByRole('region', { name: 'Intent cards' })).toHaveCount(0);
    });

    await test.step('And no view link is shown', async () => {
      await expect(page.getByRole('region', { name: 'View link' })).toHaveCount(0);
    });
  });
});
