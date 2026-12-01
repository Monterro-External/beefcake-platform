// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { seededToday } from '../helpers';
import { registrationFor } from '../member-registration/registration';
import { expectAnswered, intentBox, intentCard, intentCards, memberIdsOf, openAs, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

const EMAIL = 'erik.holm@example.se';
const TEXT = `register new member Erik Holm ${EMAIL} Solna Alla Gym`;

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-11 With the generative model unavailable the card still registers a member', { tag: ['@error', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    let tenantId = '';

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
      arrange.noMember({ email: EMAIL });
    });

    await test.step('And the generative model is unavailable', async () => {
      await arrange.fake({ unavailable: ['read'] });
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
    const confirm = card.getByRole('button', { name: 'Confirm', exact: true });

    await test.step('Then the first intent card is "Register a new member" under Members', async () => {
      await expect(intentBox(page)).toBeVisible();
      await expect(intentCards(page).first()).toHaveAccessibleName('Register a new member');
      await expect(card.getByRole('heading', { name: 'Members', exact: true })).toBeVisible();
    });

    await test.step('And the name and email fields are empty', async () => {
      await expect(card.getByLabel('Name', { exact: true })).toHaveValue('');
      await expect(card.getByLabel('Email', { exact: true })).toHaveValue('');
      // What the decision model answers is there all the same.
      await expect(card.getByLabel('Home site').locator('option:checked')).toHaveText('Solna');
      await expect(card.getByLabel('Plan').locator('option:checked')).toHaveText('Alla Gym');
      await expect(confirm).toBeDisabled();
    });

    await test.step('When the front desk fills in Erik Holm and erik.holm@example.se and confirms the card', async () => {
      await card.getByLabel('Name', { exact: true }).fill('Erik Holm');
      await card.getByLabel('Email', { exact: true }).fill(EMAIL);
      await expectAnswered(page);
      await expect(card.getByText('Erik Holm joins Solna on Alla Gym from')).toBeVisible();
      await expect(confirm).toBeEnabled();
      await confirm.click();
      await expect(card.getByText('Erik Holm is a member.')).toBeVisible();
    });

    await test.step('Then Erik Holm is a member of Puls Träning', async () => {
      expect(memberIdsOf({ email: EMAIL })).toHaveLength(1);
      expect(registrationFor(tenantId, EMAIL)).toMatchObject({
        name: 'Erik Holm',
        siteName: 'Solna',
        planName: 'Alla Gym',
        status: 'active',
        startedOn: seededToday(),
      });
    });
  });
});
