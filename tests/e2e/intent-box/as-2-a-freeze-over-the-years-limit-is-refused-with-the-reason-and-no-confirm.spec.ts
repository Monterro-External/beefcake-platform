// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { type ArrangedMember, freezesOf, intentBox, intentCard, openAs, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

/** What the member page says when a freeze would pass the tenant's months per year. */
const ANNUAL_LIMIT = 'That would break the annual freeze limit.';

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test("AS-2 A freeze over the year's limit is refused with the reason and no Confirm", { tag: ['@error', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    let sara: ArrangedMember;

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And Sara Lind of Puls Träning has used all the freeze months allowed this year', async () => {
      // Puls Träning allows 6 months in any 12: two finished freezes of 3 months each use them up.
      sara = arrange.member({
        name: 'Sara Lind',
        freezes: [
          { startsIn: -200, days: 90, months: 3 },
          { startsIn: -100, days: 90, months: 3 },
        ],
      });
      expect(freezesOf(sara.subscriptionId)).toHaveLength(2);
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "freeze sara lind 1 month injury" in the intent box', async () => {
      await typeInIntentBox(page, 'freeze sara lind 1 month injury');
    });

    const card = intentCard(page, 'Freeze a subscription');

    await test.step("Then the Freeze a subscription card shows the same refusal as Sara Lind's member page", async () => {
      await expect(card.getByLabel('Member')).toHaveValue('Sara Lind');
      await expect(card.getByText(ANNUAL_LIMIT, { exact: true })).toBeVisible();

      // The member page, asked for the same freeze, answers in the same words. Same tab: the
      // PR evidence takes one video per scenario, and a second page records a second one.
      await page.goto(`/app/members/${sara.memberId}`);
      await expect(page.getByRole('heading', { name: 'Sara Lind', exact: true })).toBeVisible();
      const freezeButton = page.getByRole('button', { name: 'Freeze membership', exact: true });
      // The innermost section around the button: the freeze form, not the whole actions panel.
      const freezeForm = page.locator('section').filter({ has: freezeButton }).last();
      await freezeForm.getByLabel(/^Months/).selectOption('1');
      await freezeForm.getByLabel(/^Reason/).selectOption({ label: 'Injury' });
      await freezeButton.click();
      const onMemberPage = page.getByRole('main').getByText(ANNUAL_LIMIT, { exact: true });
      await expect(onMemberPage).toBeVisible();

      // The box is on this page too: the card and the member page now say it side by side.
      await typeInIntentBox(page, 'freeze sara lind 1 month injury');
      await expect(card.getByText(ANNUAL_LIMIT, { exact: true })).toBeVisible();
      await expect(onMemberPage).toBeVisible();
    });

    await test.step('And the card offers no Confirm', async () => {
      await expect(card.getByText(ANNUAL_LIMIT, { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
      expect(freezesOf(sara.subscriptionId)).toHaveLength(2);
    });
  });
});
