// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { personaFor, signIn } from '../helpers';
import { intentBox, navItems, test } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-22 Front desk cannot turn the intent box on', { tag: ['@negative', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is off for Puls Träning', async () => {
      arrange.flag('Puls Träning', false);
    });

    await test.step('And the front desk at Puls Träning is signed in', async () => {
      await signIn(context, personaFor('front_desk', 'Puls Träning').userId);
    });

    await test.step('When the front desk opens the overview', async () => {
      await page.goto('/app');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
    });

    await test.step('Then no intent box is shown', async () => {
      await expect(intentBox(page)).toHaveCount(0);
    });

    await test.step('And Settings offers the front desk no switch for the intent box', async () => {
      // No way there from the nav, and nothing to press when the address is typed.
      expect(await navItems(page)).not.toContain('Settings');
      await page.goto('/app/settings');
      await expect(page.getByText('Front desk cannot see settings.')).toBeVisible();
      await expect(page.getByRole('button', { name: /intent box/i })).toHaveCount(0);
      await expect(page.getByText('Intent box', { exact: true })).toHaveCount(0);
      await expect(intentBox(page)).toHaveCount(0);
    });
  });
});
