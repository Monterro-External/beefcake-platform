// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import type { Locator } from '@playwright/test';
import { expect, recordEvidence } from '../evidence';
import { type ArrangedMember, intentBox, intentCard, intentCards, openAs, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

const FIGURES = ['Plan', 'Price', 'Binding until', 'Card'] as const;

/** The value beside a label in a definition list. */
function figure(within: Locator, label: string): Locator {
  return within.locator('dt').getByText(label, { exact: true }).locator('xpath=following-sibling::dd[1]');
}

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-14 Front desk sees a member\'s subscription in the card', { tag: ['@happy', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    let sara: ArrangedMember;
    const shown: Record<string, string> = {};

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And Sara Lind is a member of Puls Träning with an active subscription', async () => {
      sara = arrange.member({ name: 'Sara Lind', bindingEndsIn: 120 });
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "show sara lind\'s subscription" in the intent box', async () => {
      await typeInIntentBox(page, "show sara lind's subscription");
    });

    const card = intentCard(page, "Show a member's subscription");

    await test.step("Then the card shows Sara Lind's plan, price, binding date, access card and status as her member page shows them", async () => {
      await expect(intentCards(page).first()).toHaveAccessibleName("Show a member's subscription");
      await expect(card.getByRole('heading', { name: 'Members', exact: true })).toBeVisible();
      await expect(card.getByLabel('Member')).toHaveValue('Sara Lind');
      await expect(figure(card, 'Plan')).toHaveText(sara.planName);
      await expect(figure(card, 'Price')).toHaveText(/^\d[\d\s,.]*\skr \/ month$/);
      await expect(figure(card, 'Binding until')).toHaveText(/^\d{1,2} \p{L}+ \d{4}$/u);
      await expect(figure(card, 'Card')).toHaveText(/^card_e2eib_/);
      await expect(figure(card, 'Status')).toHaveText('Active');
      for (const label of [...FIGURES, 'Status']) shown[label] = await figure(card, label).innerText();
      // A know card answers; there is nothing to confirm.
      await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
    });

    await test.step('When the front desk chooses "Open member"', async () => {
      await card.getByRole('link', { name: 'Open member', exact: true }).click();
    });

    await test.step("Then Sara Lind's member page is shown", async () => {
      await expect(page).toHaveURL(new RegExp(`/app/members/${sara.memberId}$`));
      await expect(page.getByRole('heading', { level: 1, name: 'Sara Lind', exact: true })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Intent cards' })).toHaveCount(0);

      // What the card showed is what her page shows.
      const membership = page
        .locator('section')
        .filter({ has: page.getByRole('heading', { name: 'Membership', exact: true }) });
      for (const label of FIGURES) await expect(figure(membership, label)).toHaveText(shown[label] as string);
      await expect(page.locator('header').filter({ has: page.getByRole('heading', { level: 1 }) }).getByText(shown.Status as string, { exact: true })).toBeVisible();
    });
  });
});
