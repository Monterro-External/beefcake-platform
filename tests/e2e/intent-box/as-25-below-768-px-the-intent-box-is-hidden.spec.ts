// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { intentBox, navItems, openAs, test } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-25 Below 768 px the intent box is hidden', { tag: ['@edge', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    const asked: string[] = [];
    page.on('request', (request) => {
      if (request.url().endsWith('/app/intent/ask')) asked.push(request.url());
    });

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('When the front desk at Puls Träning opens the overview on a screen 600 px wide', async () => {
      // recordEvidence fixes the viewport at 1280 px; a phone is narrower.
      await page.setViewportSize({ width: 600, height: 720 });
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
    });

    await test.step('Then no intent box is shown', async () => {
      await expect(intentBox(page)).toBeHidden();
      // Nothing of it is left on the page: no row, no shortcut hint, and the nav is as it is today.
      await expect(page.getByText('⌘K', { exact: true })).toBeHidden();
      expect(await navItems(page)).toContain('Members');
      // The shortcut has no box to go to, so nothing can be typed and nothing is asked.
      await page.keyboard.press('ControlOrMeta+k');
      await page.keyboard.type('freeze sara');
      await expect(page.getByRole('region', { name: 'Intent cards' })).toHaveCount(0);
      expect(asked).toEqual([]);
    });
  });
});
