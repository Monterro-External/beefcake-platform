// spec: specs/BCPLA-101-intent-catalogue.md
// seed: tests/e2e/intent-catalogue/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { intentBox, openAs, test, typeInIntentBox } from '../intent-box/intent-box';

test.use(recordEvidence);

test.describe('Signposts, view links and Wrong? in the intent box', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-6 Front desk changing a setting gets neither an intent card nor a link', { tag: ['@BCPLA-101', '@negative'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And the intent engine takes "uppsägningstid 60 dagar" for Change a setting and the view Settings', async () => {
      await arrange.fake({
        answers: [
          {
            text: 'uppsägningstid 60 dagar',
            decide: { on_topic: 0.95, intent: { 'Change a setting': 0.8 }, view: { Settings: 0.8 } },
          },
        ],
      });
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "uppsägningstid 60 dagar" in the intent box', async () => {
      await typeInIntentBox(page, 'uppsägningstid 60 dagar');
    });

    await test.step('Then no intent card is shown', async () => {
      await expect(page.getByRole('region', { name: 'Intent cards' })).toHaveCount(0);
    });

    await test.step('And no view link is shown', async () => {
      await expect(page.getByRole('region', { name: 'View link' })).toHaveCount(0);
    });
  });
});
