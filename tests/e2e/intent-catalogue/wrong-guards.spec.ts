// spec: specs/BCPLA-101-intent-catalogue.md
// seed: tests/e2e/intent-catalogue/seed.spec.ts

import type { Route } from '@playwright/test';
import { expect } from '../evidence';
import { intentBox, intentCard, openAs, test, typeInIntentBox } from '../intent-box/intent-box';

// What "Wrong?" must not leave open, beside AS-9 and AS-10 (AC6: "Pressing it
// closes the card or link"): Enter follows no reported view link, the reported
// link does not come back while the next ask is on its way, and an intent card
// whose Confirm is on its way cannot also be reported. The decision Enter makes
// is unit-tested in tests/unit/intent-wrong-guards.test.ts.

const ASK = '**/app/intent/ask';
const BOOK = 'book erik on spinning tomorrow';
const THANKS = "Thanks, we'll look at it.";

// No Spec tag: these are not scenarios of the Spec, and the PR evidence job
// expects a video and a timeline from every test it finds under a Spec's tag.
test.describe('What Wrong? closes stays closed', { tag: ['@intent-box'] }, () => {
  test.setTimeout(90_000);

  test.beforeEach(async ({ intentBox: arrange }) => {
    arrange.flag('Puls Träning', true);
    await arrange.fake({
      answers: [
        { text: BOOK, decide: { on_topic: 0.95, intent: { 'Book a class': 0.8 } } },
        {
          text: 'freeze sara lind 2 months injury',
          decide: { on_topic: 0.95, intent: { 'Freeze a subscription': 0.8 } },
        },
      ],
    });
  });

  test('Enter after Wrong? on a view link does not follow the link', { tag: '@negative' }, async ({ page, context }) => {
    await openAs(page, context, 'front_desk', 'Puls Träning');
    await typeInIntentBox(page, BOOK);
    const viewLink = page.getByRole('region', { name: 'View link' });
    await expect(viewLink.getByRole('link', { name: 'Open Classes' })).toBeVisible();
    const before = new URL(page.url()).pathname;

    await viewLink.getByRole('button', { name: 'Wrong?' }).click();
    await expect(page.getByText(THANKS)).toBeVisible();
    await expect(intentBox(page)).toBeFocused();
    await intentBox(page).press('Enter');
    // A followed link would navigate at once; give it the time it would take.
    await page.waitForTimeout(1_000);

    expect(new URL(page.url()).pathname).toBe(before);
    await expect(page.getByText(THANKS)).toBeVisible();
    await expect(viewLink).toHaveCount(0);
  });

  test('a reported view link does not come back while the next ask is on its way', { tag: '@negative' }, async ({
    page,
    context,
  }) => {
    await openAs(page, context, 'front_desk', 'Puls Träning');
    await typeInIntentBox(page, BOOK);
    const viewLink = page.getByRole('region', { name: 'View link' });
    await expect(viewLink).toBeVisible();
    await viewLink.getByRole('button', { name: 'Wrong?' }).click();
    await expect(page.getByText(THANKS)).toBeVisible();

    // The next ask never answers, so the box stays waiting for it.
    await page.route(ASK, () => {});
    const sent = page.waitForRequest(ASK);
    await intentBox(page).press('End');
    await intentBox(page).pressSequentially(' at 18');
    await sent;

    await expect(page.locator('[aria-busy]').filter({ has: intentBox(page) })).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByText(THANKS)).toHaveCount(0);
    await expect(viewLink).toHaveCount(0);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('a reported view link is gone at once when staff type on, long before the ask is given up', { tag: '@negative' }, async ({
    page,
    context,
  }) => {
    await openAs(page, context, 'front_desk', 'Puls Träning');
    await typeInIntentBox(page, BOOK);
    const viewLink = page.getByRole('region', { name: 'View link' });
    await viewLink.getByRole('button', { name: 'Wrong?' }).click();
    await expect(page.getByText(THANKS)).toBeVisible();

    // The next ask never answers; after 10 seconds the box gives it up, which would also close the link.
    await page.route(ASK, () => {});
    const sent = page.waitForRequest(ASK);
    await intentBox(page).press('End');
    await intentBox(page).pressSequentially(' at 18');
    await sent;

    await expect(viewLink).toHaveCount(0, { timeout: 2_000 });
    await expect(page.getByText(/No answer after 10 seconds/)).toHaveCount(0);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('Wrong? cannot be pressed while the intent card is being confirmed', { tag: '@negative' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.member({ name: 'Sara Lind' });
    await openAs(page, context, 'front_desk', 'Puls Träning');
    await typeInIntentBox(page, 'freeze sara lind 2 months injury');
    const card = intentCard(page, 'Freeze a subscription');
    const confirm = card.getByRole('button', { name: 'Confirm', exact: true });
    await expect(confirm).toBeEnabled();
    const wrong = card.getByRole('button', { name: 'Wrong?' });
    await expect(wrong).toBeEnabled();

    // Hold the Confirm's server action until Wrong? has been looked at.
    let held: Route | undefined;
    const arrived = new Promise<void>((resolve) => {
      void page.route('**/app**', async (route) => {
        const request = route.request();
        if (request.method() !== 'POST' || request.headers()['next-action'] === undefined) {
          await route.fallback();
          return;
        }
        held = route;
        resolve();
      });
    });

    await confirm.click();
    await arrived;
    await expect(wrong).toBeDisabled();

    await held?.continue();
    await expect(card.getByText(/^Frozen from /)).toBeVisible();
    await expect(wrong).toHaveCount(0);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });
});
