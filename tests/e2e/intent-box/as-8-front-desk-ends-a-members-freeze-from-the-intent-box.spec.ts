// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import type { Locator } from '@playwright/test';
import { expect, recordEvidence } from '../evidence';
import { seededToday } from '../helpers';
import {
  type ArrangedMember,
  addDays,
  freezesOf,
  freezesTable,
  intentBox,
  intentCard,
  intentCards,
  openAs,
  test,
  typeInIntentBox,
} from './intent-box';

test.use(recordEvidence);

/** A plain date as the tenant surface shows it at Puls Träning (sv-SE): 26 aug 2026. */
function shown(day: string): string {
  const months = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
  const [year, month, dayOfMonth] = day.split('-').map(Number) as [number, number, number];
  return `${dayOfMonth} ${months[month - 1]} ${year}`;
}

/** The first day back after a freeze of whole months: the same day of the month, clamped to the month's length. */
function monthsLater(day: string, months: number): string {
  const [year, month, dayOfMonth] = day.split('-').map(Number) as [number, number, number];
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(dayOfMonth, last));
  return target.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The value beside a label in a definition list. */
function figure(within: Locator, label: string): Locator {
  return within.locator('dt').getByText(label, { exact: true }).locator('xpath=following-sibling::dd[1]');
}

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test("AS-8 Front desk ends a member's freeze from the intent box", { tag: ['@happy', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    const today = seededToday();
    // A 2-month freeze that started 10 days ago.
    const startsOn = addDays(today, -10);
    const endsOn = addDays(monthsLater(startsOn, 2), -1);
    // The binding date the freeze pushed out by its whole length.
    const bindingUntil = addDays(today, 200);
    // Ending it today gives back every frozen day after today.
    const bindingAfter = addDays(bindingUntil, -daysBetween(today, endsOn));
    let sara: ArrangedMember;

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And Sara Lind of Puls Träning has a subscription in its binding period', async () => {
      sara = arrange.member({
        name: 'Sara Lind',
        planName: 'Alla Gym 12',
        bindingEndsIn: 200,
        freezes: [{ startsIn: -10, days: daysBetween(startsOn, endsOn) + 1, months: 2 }],
      });
    });

    await test.step('And Sara Lind has a 2-month freeze that started 10 days ago and pushed her binding date out', async () => {
      expect(freezesOf(sara.subscriptionId)).toEqual([{ startsOn, endsOn, months: 2, reason: 'travel' }]);
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step(`When the front desk types "end sara lind's freeze" in the intent box`, async () => {
      await typeInIntentBox(page, "end sara lind's freeze");
    });

    const card = intentCard(page, 'End a freeze');

    await test.step('Then the first intent card is "End a freeze" under Members', async () => {
      await expect(intentCards(page).first()).toHaveAccessibleName('End a freeze');
      await expect(card.getByRole('heading', { name: 'Members', exact: true })).toBeVisible();
      await expect(card.getByLabel('Member')).toHaveValue('Sara Lind');
    });

    await test.step('And the card says the freeze ends today', async () => {
      await expect(
        card.getByText(`Sara Lind's freeze from ${shown(startsOn)} to ${shown(endsOn)} ends today, ${shown(today)}.`),
      ).toBeVisible();
    });

    await test.step("And the card gives a binding date earlier than Sara Lind's member page shows", async () => {
      expect(bindingAfter < bindingUntil).toBe(true);
      await expect(
        card.getByText(`The binding period moves back from ${shown(bindingUntil)} to ${shown(bindingAfter)}.`),
      ).toBeVisible();
    });

    await test.step('When the front desk confirms the card', async () => {
      await card.getByRole('button', { name: 'Confirm', exact: true }).click();
      await expect(card.getByText('Freeze removed. The card works again tonight, once access syncs.')).toBeVisible();
      await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
    });

    await test.step("Then Sara Lind's member page shows her freeze ending today", async () => {
      await page.goto(`/app/members/${sara.memberId}`);
      await expect(page.getByRole('heading', { name: 'Sara Lind', exact: true })).toBeVisible();
      const row = freezesTable(page).locator('tbody tr');
      await expect(row).toHaveCount(1);
      await expect(row.getByRole('cell').nth(0)).toHaveText(shown(startsOn));
      await expect(row.getByRole('cell').nth(1)).toContainText(shown(today));
      expect(freezesOf(sara.subscriptionId)).toEqual([{ startsOn, endsOn: today, months: 2, reason: 'travel' }]);
    });

    await test.step("And Sara Lind's member page shows the binding date the card gave", async () => {
      await expect(figure(page.locator('main'), 'Binding until')).toHaveText(shown(bindingAfter));
    });
  });
});
