// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { chipsOf, expectAnswered, intentBox, intentCard, membersNamed, openAs, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-3 Two members with the same name show as choices and Confirm waits for one', { tag: ['@edge', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And Anna Berg and Anna Holm are members of Puls Träning', async () => {
      arrange.member({ name: 'Anna Berg' });
      arrange.member({ name: 'Anna Holm' });
      // The seed has more Annas at Puls Träning than a card offers; these two are the ones the scenario is about.
      arrange.onlyArrangedNamed('Anna');
      expect(membersNamed('Puls Träning', 'Anna').map((member) => member.name).sort()).toEqual(['Anna Berg', 'Anna Holm']);
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "freeze anna 2 months injury" in the intent box', async () => {
      await typeInIntentBox(page, 'freeze anna 2 months injury');
    });

    const card = intentCard(page, 'Freeze a subscription');
    const chips = chipsOf(card);
    const confirm = card.getByRole('button', { name: 'Confirm', exact: true });

    await test.step('Then the member field offers Anna Berg and Anna Holm', async () => {
      await expect(chips).toHaveCount(2);
      await expect(chips.nth(0)).toContainText('Anna Berg');
      await expect(chips.nth(1)).toContainText('Anna Holm');
      // The rest of the card is read from the text already.
      await expect(card.getByLabel('Length')).toHaveValue('2');
      await expect(card.getByLabel('Reason').locator('option:checked')).toHaveText('Injury');
    });

    await test.step('And Confirm is disabled', async () => {
      await expect(confirm).toBeDisabled();
    });

    await test.step('When the front desk chooses Anna Holm', async () => {
      await chips.filter({ hasText: 'Anna Holm' }).click();
      await expectAnswered(page);
    });

    await test.step('Then the member field shows Anna Holm', async () => {
      await expect(card.getByLabel('Member')).toHaveValue('Anna Holm');
      await expect(chips).toHaveCount(0);
    });

    await test.step('And Confirm is enabled', async () => {
      await expect(confirm).toBeEnabled();
      await expect(card.getByText("Anna Holm's subscription is frozen from")).toBeVisible();
    });
  });
});
