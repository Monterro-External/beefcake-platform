// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { chipsOf, expectAnswered, intentBox, intentCard, openAs, test, typeAfterInIntentBox, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-6 A member chosen by hand stays when more text is typed', { tag: ['@edge', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    const card = intentCard(page, 'Freeze a subscription');

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And Anna Berg and Anna Holm are members of Puls Träning', async () => {
      arrange.member({ name: 'Anna Berg' });
      arrange.member({ name: 'Anna Holm' });
      // The seed has more Annas at Puls Träning than a card offers; these two are the ones the scenario is about.
      arrange.onlyArrangedNamed('Anna');
    });

    await test.step('And the front desk at Puls Träning has typed "freeze anna" in the intent box and chosen Anna Holm', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await typeInIntentBox(page, 'freeze anna');
      await chipsOf(card).filter({ hasText: 'Anna Holm' }).click();
      await expectAnswered(page);
      await expect(card.getByLabel('Member')).toHaveValue('Anna Holm');
    });

    await test.step('When the front desk types " berg 2 months" after the text in the intent box', async () => {
      await typeAfterInIntentBox(page, ' berg 2 months');
      await expect(intentBox(page)).toHaveValue('freeze anna berg 2 months');
    });

    await test.step('Then the member field still shows Anna Holm', async () => {
      // The new text was read: the length it gives is on the card.
      await expect(card.getByLabel('Length')).toHaveValue('2');
      await expect(card.getByLabel('Member')).toHaveValue('Anna Holm');
      await expect(card.getByText('Anna Berg')).toHaveCount(0);
    });
  });
});
