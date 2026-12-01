// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { seededToday } from '../helpers';
import {
  type ArrangedMember,
  addDays,
  eventMark,
  eventsSince,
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

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-1 Front desk freezes a subscription from the intent box', { tag: ['@happy', '@smoke', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    const today = seededToday();
    const resumesOn = monthsLater(today, 2);
    const endsOn = addDays(resumesOn, -1);
    let sara: ArrangedMember;
    let frontDesk: string;
    let mark: number;

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And Sara Lind is a member of Puls Träning with an active subscription and no freezes', async () => {
      sara = arrange.member({ name: 'Sara Lind' });
      expect(freezesOf(sara.subscriptionId)).toEqual([]);
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      frontDesk = (await openAs(page, context, 'front_desk', 'Puls Träning')).userId;
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "freeze sara lind 2 months injury" in the intent box', async () => {
      // Ctrl+K (⌘K on a Mac) puts the cursor in the box from anywhere on the page.
      await page.getByRole('heading', { level: 1 }).first().click();
      await page.keyboard.press('ControlOrMeta+k');
      await expect(intentBox(page)).toBeFocused();
      mark = eventMark();
      await typeInIntentBox(page, 'freeze sara lind 2 months injury');
    });

    const card = intentCard(page, 'Freeze a subscription');

    await test.step('Then the first intent card is "Freeze a subscription" under Members', async () => {
      await expect(intentCards(page).first()).toHaveAccessibleName('Freeze a subscription');
      await expect(card.getByRole('heading', { name: 'Members', exact: true })).toBeVisible();
    });

    await test.step('And the card shows Sara Lind, 2 months and Injury', async () => {
      await expect(card.getByLabel('Member')).toHaveValue('Sara Lind');
      await expect(card.getByLabel('Length')).toHaveValue('2');
      await expect(card.getByText('months', { exact: true })).toBeVisible();
      await expect(card.getByLabel('Reason').locator('option:checked')).toHaveText('Injury');
      await expect(card.getByLabel('Start date')).toHaveValue(today);
      // The text names a member, so the card says where personal data goes (user story 33).
      await expect(card.getByRole('note')).toHaveText(
        'The text you typed contains personal data and goes to TypeSafe (United States) and Grunden (Sweden).',
      );
    });

    await test.step('And the card states from which day to which day the subscription is frozen', async () => {
      await expect(
        card.getByText(`Sara Lind's subscription is frozen from ${shown(today)} to ${shown(endsOn)}`),
      ).toBeVisible();
    });

    await test.step('When the front desk confirms the card', async () => {
      await card.getByRole('button', { name: 'Confirm', exact: true }).click();
    });

    await test.step('Then the card says the subscription is frozen', async () => {
      await expect(card.getByText(`Frozen from ${today} to ${endsOn}. Back on ${resumesOn}.`)).toBeVisible();
      await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);

      // The confirmed intent card is recorded as a usage event, beside the event the freeze itself records.
      await expect.poll(() => eventsSince(mark, 'Puls Träning', 'intent.')).toHaveLength(1);
      const [usage] = eventsSince(mark, 'Puls Träning', 'intent.');
      expect(usage).toMatchObject({
        action: 'intent.confirmed',
        actorId: frontDesk,
        subjectType: 'intent',
        subjectId: 'freeze-subscription',
        // Typed in one go, then one pause before Confirm; nothing on the card was set by hand.
        payload: { intent_id: 'freeze-subscription', pauses: 1, fields_corrected: 0 },
      });
      expect(Object.keys(usage?.payload ?? {}).sort()).toEqual(['fields_corrected', 'intent_id', 'ms_to_confirm', 'pauses']);
      expect(usage?.payload.ms_to_confirm).toBeGreaterThan(0);
      expect(usage?.payload.ms_to_confirm).toBeLessThan(90_000);
      expect(
        eventsSince(mark, 'Puls Träning', 'subscription.')
          .filter((event) => event.subjectId === sara.subscriptionId)
          .map((event) => event.action),
      ).toEqual(['subscription.frozen']);
    });

    await test.step("And Sara Lind's member page shows the freeze", async () => {
      await page.goto(`/app/members/${sara.memberId}`);
      await expect(page.getByRole('heading', { name: 'Sara Lind', exact: true })).toBeVisible();
      const row = freezesTable(page).locator('tbody tr');
      await expect(row).toHaveCount(1);
      await expect(row.getByRole('cell').nth(0)).toHaveText(shown(today));
      await expect(row.getByRole('cell').nth(1)).toContainText(shown(endsOn));
      await expect(row.getByRole('cell').nth(2)).toHaveText('2');
      await expect(row.getByRole('cell').nth(3)).toHaveText('Injury');
      expect(freezesOf(sara.subscriptionId)).toEqual([{ startsOn: today, endsOn, months: 2, reason: 'injury' }]);
      // Leaving the page after a Confirm is no dismissal: the one usage event is still the only one.
      expect(eventsSince(mark, 'Puls Träning', 'intent.').map((event) => event.action)).toEqual(['intent.confirmed']);
    });
  });
});
