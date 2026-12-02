// spec: specs/BCPLA-101-intent-catalogue.md
// seed: tests/e2e/intent-catalogue/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { intentBox, openAs, test, typeInIntentBox } from '../intent-box/intent-box';

test.use(recordEvidence);

test.describe('Signposts, view links and Wrong? in the intent box', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-3 Front desk asking who has not paid is offered the Overview', { tag: ['@BCPLA-101', '@edge'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And the intent engine takes "vilka har inte betalat" for the signpost Who has not paid', async () => {
      await arrange.fake({
        answers: [{ text: 'vilka har inte betalat', decide: { on_topic: 0.95, intent: { 'Who has not paid': 0.8 } } }],
      });
    });

    await test.step('And the front desk at Puls Träning is on Members', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning', '/app/members');
      await expect(page.getByRole('heading', { name: 'Members', exact: true })).toBeVisible();
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "vilka har inte betalat" in the intent box', async () => {
      await typeInIntentBox(page, 'vilka har inte betalat');
    });

    await test.step('Then no intent card is shown', async () => {
      await expect(page.getByRole('region', { name: 'Intent cards' })).toHaveCount(0);
    });

    await test.step('And the intent box offers "Open Overview"', async () => {
      const viewLink = page.getByRole('region', { name: 'View link' });
      await expect(viewLink.getByRole('link', { name: 'Open Overview' })).toHaveAttribute('href', '/app');
      await expect(viewLink.getByRole('button', { name: 'Wrong?' })).toBeVisible();
    });
  });
});
