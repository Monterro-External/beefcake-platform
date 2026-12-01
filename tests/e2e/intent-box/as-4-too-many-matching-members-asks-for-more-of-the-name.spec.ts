// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { chipsOf, intentBox, intentCard, membersNamed, openAs, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-4 Too many matching members asks for more of the name', { tag: ['@edge', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    let annas = 0;

    await test.step('Given the intent box is on for Nordic Fitness Group', async () => {
      arrange.flag('Nordic Fitness Group', true);
    });

    await test.step('And more than 5 members of Nordic Fitness Group have a first name starting with "Anna"', async () => {
      annas = membersNamed('Nordic Fitness Group', 'Anna').length;
      expect(annas).toBeGreaterThan(5);
    });

    await test.step('And the front desk at Nordic Fitness Group is on the overview', async () => {
      await openAs(page, context, 'front_desk', 'Nordic Fitness Group');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "freeze anna" in the intent box', async () => {
      await typeInIntentBox(page, 'freeze anna');
    });

    await test.step('Then the member field reads how many members match and asks to type more of the name', async () => {
      const card = intentCard(page, 'Freeze a subscription');
      await expect(card.getByText(`${annas} members match, type more of the name`, { exact: true })).toBeVisible();
      // Nobody is offered to choose from, and nothing can be confirmed.
      await expect(chipsOf(card)).toHaveCount(0);
      await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toBeDisabled();
    });
  });
});
