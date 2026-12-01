// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { signIn } from '../helpers';
import { intentBox, test } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-23 Staff see the vendor notice once before their first use', { tag: ['@happy', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    const asks: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/app/intent/')) asks.push(request.url());
    });
    const notice = page.getByRole('note', { name: 'Before your first use' });

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And a site manager of Puls Träning has never used the intent box', async () => {
      const siteManager = arrange.neverUsed('site_manager', 'Puls Träning');
      await signIn(context, siteManager.userId);
      await page.goto('/app');
      await expect(intentBox(page)).toBeVisible();
      await expect(notice).toHaveCount(0);
    });

    await test.step('When the site manager puts the cursor in the intent box', async () => {
      await intentBox(page).click();
    });

    await test.step('Then a notice says that what is typed goes to TypeSafe in the United States and Grunden in Sweden', async () => {
      await expect(notice).toBeVisible();
      await expect(notice).toContainText('What you type in the intent box goes to TypeSafe in the United States and Grunden in Sweden');
      // Nothing has been sent, and nothing is until the notice is acknowledged.
      expect(asks).toEqual([]);
    });

    await test.step('When the site manager acknowledges the notice and reloads the overview', async () => {
      await notice.getByRole('button', { name: 'I understand', exact: true }).click();
      await expect(notice).toHaveCount(0);
      await page.reload();
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('And the site manager puts the cursor in the intent box again', async () => {
      await intentBox(page).click();
      await expect(intentBox(page)).toBeFocused();
    });

    await test.step('Then no notice is shown', async () => {
      await expect(notice).toHaveCount(0);
    });
  });
});
