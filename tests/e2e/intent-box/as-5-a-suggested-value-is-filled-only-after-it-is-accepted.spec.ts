// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { expectAnswered, freezesOf, intentBox, intentCard, openAs, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

const TEXT = 'freeze sara lind 2 months knee';

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-5 A suggested value is filled only after it is accepted', { tag: ['@edge', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And Sara Lind is a member of Puls Träning with an active subscription and no freezes', async () => {
      const sara = arrange.member({ name: 'Sara Lind' });
      expect(freezesOf(sara.subscriptionId)).toEqual([]);
    });

    await test.step('And the intent engine is fairly sure the reason in "freeze sara lind 2 months knee" is Injury', async () => {
      // 0.60: over the 0.50 a suggestion needs, under the 0.85 a filled value needs.
      await arrange.fake({
        answers: [
          {
            text: TEXT,
            decide: { 'freeze-subscription.reason': { Injury: 0.6 }, 'freeze-subscription.reason.mentioned': 0.9 },
          },
        ],
      });
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "freeze sara lind 2 months knee" in the intent box', async () => {
      await typeInIntentBox(page, TEXT);
    });

    const card = intentCard(page, 'Freeze a subscription');
    const accept = card.getByRole('button', { name: 'Accept Injury', exact: true });
    const confirm = card.getByRole('button', { name: 'Confirm', exact: true });

    await test.step('Then the reason field suggests Injury', async () => {
      await expect(accept).toBeVisible();
      await expect(card.getByLabel('Reason').locator('option:checked')).toHaveText('Injury');
      // The fields the text states outright are filled, with nothing to accept.
      await expect(card.getByLabel('Member')).toHaveValue('Sara Lind');
      await expect(card.getByLabel('Length')).toHaveValue('2');
      await expect(card.getByRole('button', { name: /^Accept/ })).toHaveCount(1);
    });

    await test.step('And Confirm is disabled', async () => {
      await expect(confirm).toBeDisabled();
    });

    await test.step('When the front desk accepts the suggested reason', async () => {
      await accept.click();
      await expectAnswered(page);
    });

    await test.step('Then the reason field shows Injury', async () => {
      await expect(card.getByLabel('Reason').locator('option:checked')).toHaveText('Injury');
      await expect(card.getByRole('button', { name: /^Accept/ })).toHaveCount(0);
    });

    await test.step('And Confirm is enabled', async () => {
      await expect(confirm).toBeEnabled();
    });
  });
});
