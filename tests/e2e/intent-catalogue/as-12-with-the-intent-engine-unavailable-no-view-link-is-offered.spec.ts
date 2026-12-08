// spec: specs/BCPLA-101-intent-catalogue.md
// seed: tests/e2e/intent-catalogue/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { intentBox, openAs, test } from '../intent-box/intent-box';

test.use(recordEvidence);

test.describe('Signposts, view links and Wrong? in the intent box', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-12 With the intent engine unavailable no view link is offered', { tag: ['@BCPLA-101', '@error'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And the intent engine is unavailable', async () => {
      await arrange.fake({ unavailable: ['decide'] });
    });

    await test.step('And the owner of Puls Träning is on the overview', async () => {
      await openAs(page, context, 'owner', 'Puls Träning');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the owner tries to type "visa betalningar"', async () => {
      const answered = page.waitForResponse((response) => response.url().includes('/app/intent/ask'));
      await intentBox(page).fill('visa betalningar');
      const response = await answered;
      expect(response.status()).toBe(200);
      expect(await response.json()).toEqual({ available: false });
    });

    await test.step('Then the intent box is hidden', async () => {
      await expect(intentBox(page)).toHaveCount(0);
      await expect(page.getByRole('region', { name: 'View link' })).toHaveCount(0);
      await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
    });

    await test.step('And the nav still shows Payments', async () => {
      await expect(page.getByRole('banner').getByRole('link', { name: 'Payments', exact: true })).toBeVisible();
    });
  });
});
