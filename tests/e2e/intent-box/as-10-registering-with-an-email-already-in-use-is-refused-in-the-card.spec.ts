// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { fillRegistration, registrationFor } from '../member-registration/registration';
import { type ArrangedMember, intentBox, intentCard, memberIdsOf, openAs, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

const EMAIL = 'sara.lind@example.se';
const TEXT = `register new member Sara Berg ${EMAIL} Solna Alla Gym`;

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-10 Registering with an email already in use is refused in the card', { tag: ['@error', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    let sara: ArrangedMember;

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And Sara Lind of Puls Träning has the email sara.lind@example.se', async () => {
      // Nobody is called Sara Berg, before or after: a retry starts from the same members.
      arrange.noMember({ name: 'Sara Berg' });
      sara = arrange.member({ name: 'Sara Lind', email: EMAIL });
      expect(registrationFor(sara.tenantId, EMAIL)).toMatchObject({ id: sara.memberId, name: 'Sara Lind' });
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    const card = intentCard(page, 'Register a new member');

    await test.step(`When the front desk types "${TEXT}" in the intent box`, async () => {
      await typeInIntentBox(page, TEXT);
      await expect(card.getByLabel('Name', { exact: true })).toHaveValue('Sara Berg');
      await expect(card.getByLabel('Email', { exact: true })).toHaveValue(EMAIL);
    });

    await test.step('And the front desk confirms the card', async () => {
      await card.getByRole('button', { name: 'Confirm', exact: true }).click();
    });

    let refusal = '';

    await test.step('Then the card shows the same refusal the registration page shows for an email in use', async () => {
      const shown = card.getByText('already uses that email address');
      await expect(shown).toBeVisible();
      refusal = (await shown.textContent()) ?? '';
      await expect(card.getByRole('link', { name: 'Open member', exact: true })).toHaveCount(0);

      // The registration page, asked the same thing, answers in the same words.
      await fillRegistration(page, 'Sara Berg', EMAIL);
      await page.getByRole('button', { name: 'Sign up', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'New member', exact: true })).toBeVisible();
      await expect(page.getByRole('main').getByText(refusal, { exact: true })).toBeVisible();
    });

    await test.step('And Puls Träning has no member called Sara Berg', async () => {
      expect(memberIdsOf({ name: 'Sara Berg' })).toEqual([]);
      expect(memberIdsOf({ email: EMAIL })).toEqual([sara.memberId]);
    });
  });
});
