// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { personaFor, signIn } from '../helpers';
import { intentBox, navItems, test } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-27 With the intent box off, the tenant pages are as they are today', { tag: ['@regression', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    const asks: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/app/intent/')) asks.push(request.url());
    });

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
      // Nothing to type in, and the shortcut finds nothing to focus: nothing is asked.
      await page.keyboard.press('ControlOrMeta+k');
      expect(asks).toEqual([]);
    });

    await test.step('And the nav shows Overview, Members, Classes and Access, as it does for front desk today', async () => {
      expect(await navItems(page)).toEqual(['Overview', 'Members', 'Classes', 'Access']);
    });
  });
});
