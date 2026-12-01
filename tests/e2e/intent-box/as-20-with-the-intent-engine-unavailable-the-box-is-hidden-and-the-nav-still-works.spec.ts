// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { engineOutageErrors, intentBox, intentCard, openAs, test } from './intent-box';

test.use(recordEvidence);

const TEXT = 'freeze sara lind 2 months injury';

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-20 With the intent engine unavailable the box is hidden and the nav still works', { tag: ['@error', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    let overview = '';

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And the decision model is unavailable', async () => {
      await arrange.fake({ unavailable: ['decide'] });
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(intentBox(page)).toBeVisible();
      overview = await page.getByRole('main').innerText();
    });

    await test.step('When the front desk types "freeze sara lind 2 months injury" in the intent box', async () => {
      const answered = page.waitForResponse((response) => response.url().includes('/app/intent/ask'));
      await intentBox(page).fill(TEXT);
      // The engine's answer to this text: unavailable, as an ordinary answer and not a failed request.
      const response = await answered;
      expect(response.status()).toBe(200);
      expect(await response.json()).toEqual({ available: false });
    });

    await test.step('Then the intent box is hidden without an error message', async () => {
      await expect(intentBox(page)).toHaveCount(0);
      await expect(page.getByRole('region', { name: 'Intent cards' })).toHaveCount(0);
      await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
      // Nothing was added to the page in the box's place: the overview reads exactly as before.
      expect(await page.getByRole('main').innerText()).toBe(overview);
      await expect(page.getByRole('banner').getByText(/unavailable|went wrong|try again|error/i)).toHaveCount(0);
      expect(pageErrors).toEqual([]);
    });

    await test.step('And the front desk can open Members from the nav', async () => {
      await page.getByRole('banner').getByRole('link', { name: 'Members', exact: true }).click();
      await expect(page).toHaveURL(/\/app\/members$/);
      await expect(page.getByRole('link', { name: 'Members', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(page.getByRole('heading', { name: 'Members', exact: true })).toBeVisible();
    });
  });
});

// Not a scenario of the Spec: the rest of AC14, "the box asks again after 60 seconds".
test.describe('Intent box on the tenant surface', { tag: ['@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('A hidden intent box asks again after 60 seconds and comes back with its text', { tag: ['@error'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    const asks: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/app/intent/ask')) asks.push(request.url());
    });

    arrange.flag('Puls Träning', true);
    arrange.member({ name: 'Sara Lind' });
    await arrange.fake({ unavailable: ['decide'] });
    // The page's timers run on a clock the test can move; until it does, time passes as usual.
    await page.clock.install();
    await openAs(page, context, 'front_desk', 'Puls Träning');

    await intentBox(page).fill(TEXT);
    await expect(intentBox(page)).toHaveCount(0);
    expect(asks).toHaveLength(1);

    await test.step('59 seconds later nothing has been asked again', async () => {
      await page.clock.fastForward(59_000);
      await page.waitForTimeout(500);
      expect(asks).toHaveLength(1);
      await expect(intentBox(page)).toHaveCount(0);
    });

    await test.step('after 60 seconds it asks again, and stays hidden while the engine is still unavailable', async () => {
      const answered = page.waitForResponse((response) => response.url().includes('/app/intent/ask'));
      await page.clock.fastForward(1_000);
      expect(await (await answered).json()).toEqual({ available: false });
      await expect(intentBox(page)).toHaveCount(0);
      expect(asks).toHaveLength(2);
      // Support finds the outage on the tenant's errors: one row, not one per ask.
      expect(engineOutageErrors('Puls Träning')).toBe(1);
    });

    await test.step('60 seconds after that, with the engine back, the box returns with the text and its card', async () => {
      await arrange.fake({});
      await page.clock.fastForward(60_000);
      await expect(intentBox(page)).toHaveValue(TEXT);
      await expect(intentCard(page, 'Freeze a subscription')).toBeVisible();
      expect(asks).toHaveLength(3);
    });
  });
});
