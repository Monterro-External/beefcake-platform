// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { seededToday, withDb } from '../helpers';
import { expectProfile, registrationFor } from '../member-registration/registration';
import { intentBox, intentCard, intentCards, memberIdsOf, openAs, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

const EMAIL = 'erik.holm@example.se';
const TEXT = `register new member Erik Holm ${EMAIL} Solna Alla Gym`;

/**
 * What a member who joins today pays first, worked out here from the plan's
 * price: its share for the days left of the month, today included, half up.
 */
function firstChargeOf(planName: string, today: string): { minor: number; days: number } {
  const plan = withDb(
    (db) =>
      db
        .prepare(
          `select p.price_minor as priceMinor from plans p join tenants t on t.id = p.tenant_id
            where t.name = 'Puls Träning' and p.name = ?`,
        )
        .get(planName) as { priceMinor: number },
  );
  const [year, month, day] = today.split('-').map(Number) as [number, number, number];
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const days = daysInMonth - day + 1;
  return { minor: Math.floor((plan.priceMinor * days) / daysInMonth + 0.5), days };
}

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-9 Front desk registers a new member with details read from the text', { tag: ['@happy', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    const today = seededToday();
    const charge = firstChargeOf('Alla Gym', today);
    let tenantId = '';

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And no member of Puls Träning has the email erik.holm@example.se', async () => {
      arrange.noMember({ email: EMAIL });
      expect(memberIdsOf({ email: EMAIL })).toEqual([]);
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      tenantId = (await openAs(page, context, 'front_desk', 'Puls Träning')).tenantId;
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step(`When the front desk types "${TEXT}" in the intent box`, async () => {
      await typeInIntentBox(page, TEXT);
    });

    const card = intentCard(page, 'Register a new member');

    await test.step('Then the first intent card is "Register a new member" under Members', async () => {
      await expect(intentCards(page).first()).toHaveAccessibleName('Register a new member');
      await expect(card.getByRole('heading', { name: 'Members', exact: true })).toBeVisible();
    });

    await test.step('And the card shows Erik Holm, erik.holm@example.se, Solna and Alla Gym', async () => {
      await expect(card.getByLabel('Name', { exact: true })).toHaveValue('Erik Holm');
      await expect(card.getByLabel('Email', { exact: true })).toHaveValue(EMAIL);
      await expect(card.getByLabel('Home site').locator('option:checked')).toHaveText('Solna');
      await expect(card.getByLabel('Plan').locator('option:checked')).toHaveText('Alla Gym');

      // More holds what the registration form also asks for, prefilled as the form prefills it.
      await expect(card.getByLabel('Phone')).toHaveCount(0);
      await card.getByRole('button', { name: 'More', exact: true }).click();
      await expect(card.getByLabel('Phone')).toHaveValue('');
      await expect(card.getByLabel('Birth year')).toHaveValue(String(Number(today.slice(0, 4)) - 32));
      await expect(card.getByLabel('Issue an access card').locator('option:checked')).toHaveText('Yes');
    });

    await test.step('And the card states the first charge', async () => {
      const amount = new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK' }).format(charge.minor / 100);
      await expect(card.getByText('Erik Holm joins Solna on Alla Gym from')).toBeVisible();
      await expect(card.getByText(`Take ${amount} now for the ${charge.days} remaining day`)).toBeVisible();
    });

    await test.step('When the front desk confirms the card', async () => {
      await card.getByRole('button', { name: 'Confirm', exact: true }).click();
      // The registration action's own answer, with the same first charge.
      await expect(
        card.getByText(`Erik Holm is a member. Take ${charge.minor / 100} SEK now for the ${charge.days} remaining days`),
      ).toBeVisible();
    });

    await test.step("Then the card links to Erik Holm's new member page", async () => {
      const [memberId] = memberIdsOf({ email: EMAIL });
      expect(memberId).toBeDefined();
      const link = card.getByRole('link', { name: 'Open member', exact: true });
      await expect(link).toHaveAttribute('href', `/app/members/${memberId}`);
      await link.click();
      await expect(page).toHaveURL(new RegExp(`/app/members/${memberId}$`));
      await expect(page.getByRole('heading', { name: 'Erik Holm', exact: true })).toBeVisible();
    });

    await test.step('And Erik Holm is a member of Puls Träning with home site Solna on Alla Gym', async () => {
      const erik = registrationFor(tenantId, EMAIL);
      expect(erik).toMatchObject({
        name: 'Erik Holm',
        siteName: 'Solna',
        planName: 'Alla Gym',
        status: 'active',
        startedOn: today,
        joinedOn: today,
      });
      await expectProfile(page, erik);
    });
  });
});
