// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect } from '../evidence';
import { expectAnswered, intentBox, intentCard, openAs, test, typeInIntentBox } from './intent-box';

// How typed details reach an intent card (BCPLA-93), beside the acceptance
// scenarios AS-9 to AS-11: the card opens on the decision model's answer while
// the generative model still reads, and a value the text does not hold as typed
// is only suggested until staff accept it.

const EMAIL = 'erik.holm@example.se';
const TEXT = `register new member Erik Holm ${EMAIL} Solna Alla Gym`;

test.describe('Typed details in the intent box', { tag: ['@intent-box', '@BCPLA-85'] }, () => {
  test.setTimeout(90_000);

  test('the card opens before the typed details are read, and they arrive in it', { tag: '@edge' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.flag('Puls Träning', true);
    // Each model takes 1.5 s: the card is due after the first answer, the details two answers later.
    await arrange.fake({ slowMs: 1500 });
    await openAs(page, context, 'front_desk', 'Puls Träning');

    const card = intentCard(page, 'Register a new member');
    const row = page.locator('[aria-busy]').filter({ has: intentBox(page) });

    await intentBox(page).fill(TEXT);
    await expect(card.getByLabel('Home site').locator('option:checked')).toHaveText('Solna');
    await expect(card.getByLabel('Name', { exact: true })).toHaveValue('');
    await expect(row).toHaveAttribute('aria-busy', 'true');

    await expect(card.getByLabel('Name', { exact: true })).toHaveValue('Erik Holm');
    await expect(card.getByLabel('Email', { exact: true })).toHaveValue(EMAIL);
    await expectAnswered(page);
  });

  test('an email the text does not hold as typed is suggested, and filled only when accepted', { tag: '@edge' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.flag('Puls Träning', true);
    arrange.noMember({ email: 'erik.holm@example.com' });
    // The generative model "corrects" the address; the decision model is sure of it all the same.
    await arrange.fake({
      answers: [
        { text: TEXT, read: { email: 'erik.holm@example.com' }, decide: { 'register-member.email.stated': 0.99 } },
      ],
    });
    await openAs(page, context, 'front_desk', 'Puls Träning');

    const card = intentCard(page, 'Register a new member');
    const confirm = card.getByRole('button', { name: 'Confirm', exact: true });

    await typeInIntentBox(page, TEXT);
    await expect(card.getByLabel('Name', { exact: true })).toHaveValue('Erik Holm');
    // Offered in the field with Accept, as every suggestion is; it is not the field's value yet.
    const accept = card.getByRole('button', { name: 'Accept erik.holm@example.com', exact: true });
    await expect(card.getByLabel('Email', { exact: true })).toHaveValue('erik.holm@example.com');
    await expect(accept).toBeVisible();
    await expect(confirm).toBeDisabled();

    await accept.click();
    await expectAnswered(page);
    await expect(card.getByLabel('Email', { exact: true })).toHaveValue('erik.holm@example.com');
    await expect(accept).toHaveCount(0);
    await expect(confirm).toBeEnabled();
  });
});
