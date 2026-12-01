// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { activeMembersOf, intentBox, intentCard, intentCards, openAs, settingOf, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-15 The owner changes the notice period and sees how many members it applies to', { tag: ['@happy', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    let activeMembers: number;

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And the notice period at Puls Träning is 30 days', async () => {
      // The fixture puts back whatever the notice period was when the test ends, pass or fail.
      arrange.setting('Puls Träning', 'notice_period_days', '30');
      activeMembers = activeMembersOf('Puls Träning');
      expect(activeMembers).toBeGreaterThan(1);
    });

    await test.step('And the owner of Puls Träning is on the overview', async () => {
      await openAs(page, context, 'owner', 'Puls Träning');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the owner types "notice period 60 days" in the intent box', async () => {
      await typeInIntentBox(page, 'notice period 60 days');
    });

    const card = intentCard(page, 'Change a setting');

    await test.step('Then the first intent card is "Change a setting" under Settings', async () => {
      await expect(intentCards(page).first()).toHaveAccessibleName('Change a setting');
      await expect(card.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
      await expect(card.getByLabel('Setting').locator('option:checked')).toHaveText('Notice period');
      await expect(card.getByLabel('New value')).toHaveValue('60');
    });

    await test.step('And the card shows 30 days changing to 60 days', async () => {
      // Old value, an arrow that a screen reader hears as "changes to", new value.
      await expect(card.getByText(/Notice period\s*30 days\s*→\s*changes to\s*60 days/)).toBeVisible();
    });

    await test.step('And the card says it applies to all active members of Puls Träning, with their number', async () => {
      await expect(card.getByText(`applies to all ${activeMembers} active members of Puls Träning`)).toBeVisible();
    });

    await test.step('And the card says notice already given keeps its dates', async () => {
      await expect(card.getByText('Notice already given keeps its dates.')).toBeVisible();
    });

    await test.step('When the owner confirms the card', async () => {
      await card.getByRole('button', { name: 'Confirm', exact: true }).click();
      // The settings action's own answer, as the Settings page shows it.
      await expect(card.getByText('notice_period_days is now 60.')).toBeVisible();
      await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
    });

    await test.step('Then Settings shows a notice period of 60 days', async () => {
      await page.goto('/app/settings');
      await expect(page.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeVisible();
      await expect(page.getByLabel('Notice period, days')).toHaveValue('60');
      expect(settingOf('Puls Träning', 'notice_period_days')).toBe('60');
    });
  });
});
