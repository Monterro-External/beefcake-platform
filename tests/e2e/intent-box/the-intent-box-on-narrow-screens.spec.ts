// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import type { Page } from '@playwright/test';
import { expect } from '../evidence';
import {
  cardSlots,
  expectStackedInOneColumn,
  intentBox,
  intentCard,
  intentCards,
  openAs,
  test,
  titleRows,
  touchTargetHeights,
  typeInIntentBox,
} from './intent-box';

// The box and its cards by screen width (BCPLA-96), beside the acceptance
// scenarios AS-24 and AS-25: as designed from 1024 px, one column with only the
// first card open from 768 px, hidden below that. The owner is used because two
// of the owner's intents can be asked for in one text.

const TWO_TASKS = 'freeze sara and notice period 60 days';
const TWO_CARDS = {
  answers: [
    {
      text: TWO_TASKS,
      decide: { on_topic: 0.95, intent: { 'Freeze a subscription': 0.6, 'Change a setting': 0.5 } },
    },
  ],
};
/** The smallest touch target a desk tablet gets, in px. */
const TOUCH_TARGET = 44;

async function width(page: Page, px: number): Promise<void> {
  await page.setViewportSize({ width: px, height: 900 });
}

test.describe('The intent box on narrow screens', { tag: ['@intent-box', '@BCPLA-85'] }, () => {
  test.setTimeout(90_000);

  test('at 1440 px the cards lie side by side, all open, the first the widest', { tag: '@happy' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.flag('Puls Träning', true);
    await arrange.fake(TWO_CARDS);
    await width(page, 1440);
    await openAs(page, context, 'owner', 'Puls Träning');

    await typeInIntentBox(page, TWO_TASKS);
    await expect(intentCards(page)).toHaveCount(2);
    await expect(titleRows(page)).toHaveCount(0);
    const first = await intentCard(page, 'Freeze a subscription').boundingBox();
    const second = await intentCard(page, 'Change a setting').boundingBox();
    expect(second?.y).toBe(first?.y);
    expect(second?.x).toBeGreaterThan((first?.x ?? 0) + (first?.width ?? 0));
    expect(first?.width).toBeGreaterThan(second?.width ?? 0);
  });

  test('at 768 px the cards stack, the others open on tap, and every control is at least 44 px high', { tag: '@edge' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.flag('Puls Träning', true);
    await arrange.fake(TWO_CARDS);
    await width(page, 768);
    await openAs(page, context, 'owner', 'Puls Träning');
    await expect(intentBox(page)).toBeVisible();

    await typeInIntentBox(page, TWO_TASKS);
    await expect(cardSlots(page)).toHaveCount(2);
    await expectStackedInOneColumn(page);
    // Only the first is open; the second is its title row.
    await expect(intentCards(page)).toHaveCount(1);
    await expect(intentCards(page).first()).toHaveAccessibleName('Freeze a subscription');
    const row = titleRows(page);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Change a setting');
    for (const height of await touchTargetHeights(page)) expect(height).toBeGreaterThanOrEqual(TOUCH_TARGET);

    await row.click();
    await expect(titleRows(page)).toHaveCount(0);
    await expect(intentCards(page)).toHaveCount(2);
    await expect(intentCard(page, 'Change a setting').getByLabel('Setting')).toBeVisible();
    // The first stays open, and the two are still one column.
    await expect(intentCard(page, 'Freeze a subscription').getByLabel('Start date')).toBeVisible();
    await expectStackedInOneColumn(page);
    const heights = await touchTargetHeights(page);
    expect(heights.length).toBeGreaterThan(4);
    for (const height of heights) expect(height).toBeGreaterThanOrEqual(TOUCH_TARGET);
  });

  test('the box is there at 768 px and gone at 767 px', { tag: '@edge' }, async ({ page, context, intentBox: arrange }) => {
    arrange.flag('Puls Träning', true);
    await width(page, 768);
    await openAs(page, context, 'front_desk', 'Puls Träning');
    await expect(intentBox(page)).toBeVisible();

    await width(page, 767);
    await expect(intentBox(page)).toBeHidden();
  });

  test('on a desk tablet a tap on the completion accepts it', { tag: '@happy' }, async ({ page, context, intentBox: arrange }) => {
    arrange.flag('Puls Träning', true);
    await width(page, 800);
    await openAs(page, context, 'front_desk', 'Puls Träning');

    await typeInIntentBox(page, 'freeze a sub');
    const completion = page.getByText('scription', { exact: true });
    await expect(completion).toBeVisible();

    await completion.click();
    await expect(intentBox(page)).toHaveValue('freeze a subscription');
    await expect(completion).toHaveCount(0);
    // The cursor stays in the box, so staff can go on typing.
    await expect(intentBox(page)).toBeFocused();
  });
});
