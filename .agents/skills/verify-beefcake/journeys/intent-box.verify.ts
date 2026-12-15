// Feature: features/intent-box.md (intent-enable, intent-notice, intent-ask, intent-confirm, intent-close).
// All through the UI: an owner turns the box on in Settings at a tenant where it
// is off, and the front desk acknowledges the first-use notice if it shows.
import { expect, test } from '@playwright/test';
import {
  eventMark,
  eventsSince,
  freezesOf,
  intentBox,
  intentCard,
  intentCards,
  settingOf,
  typeInIntentBox,
} from '../../../../tests/e2e/intent-box/intent-box';
import { cleanMember, expectMessage, personaFor, seededToday, signIn } from '../../../../tests/e2e/helpers';

const TENANT = 'Puls Träning';
const ENABLE_AT = ['Träningsverket Lund', 'Kraft Trening'];

test('the front desk freezes a membership from the intent box', async ({ page, context }, testInfo) => {
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  const frontDesk = personaFor('front_desk', TENANT);
  const member = cleanMember(frontDesk.tenantId);
  const today = seededToday();
  const skipped: string[] = [];

  await test.step('intent-enable: an owner turns the box on in Settings', async () => {
    // The seed has the box on at Puls Träning, so the switch is driven at a
    // tenant where it is off. It stays on there until cleanup restores the database.
    const tenant = ENABLE_AT.find((name) => settingOf(name, 'flag_intent_box') !== 'true');
    if (tenant === undefined) {
      skipped.push(`intent-enable: the box is already on at ${ENABLE_AT.join(' and ')}`);
      return;
    }
    await signIn(context, personaFor('owner', tenant).userId);
    await page.goto('/app/settings');
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Turn on the intent box', exact: true }).click();
    await expect(page.getByRole('list', { name: 'Sub-processors' })).toBeVisible();
    await shot('0-settings-sub-processors');
    await page.getByRole('button', { name: 'Accept and turn on', exact: true }).click();
    await expect(page.getByText('The intent box is on.', { exact: true })).toBeVisible();
    expect(settingOf(tenant, 'flag_intent_box')).toBe('true');
    await shot('0-settings-on');
  });

  await test.step('intent-notice: the front desk acknowledges the first-use notice if it shows', async () => {
    await context.clearCookies();
    await signIn(context, frontDesk.userId);
    await page.goto('/app');
    await intentBox(page).click();
    const notice = page.getByRole('note', { name: 'Before your first use' });
    if (await notice.isVisible()) {
      await shot('0-first-use-notice');
      await notice.getByRole('button', { name: 'I understand', exact: true }).click();
      await page.reload();
      await intentBox(page).click();
      await expect(notice).toHaveCount(0);
    } else {
      skipped.push('intent-notice: this front desk user had already acknowledged the notice');
    }
  });

  const card = intentCard(page, 'Freeze a subscription');
  // Before the close step: closing a card records intent.dismissed.
  const mark = eventMark();

  await test.step('intent-close: clearing the text closes every card and saves nothing', async () => {
    await typeInIntentBox(page, `freeze ${member.name.toLowerCase()} 2 months injury`);
    await expect(card).toBeVisible();
    await intentBox(page).fill('');
    await expect(intentCards(page)).toHaveCount(0, { timeout: 2_000 });
    expect(freezesOf(member.subscriptionId)).toEqual([]);
    await shot('1-closed');
  });

  await test.step('intent-ask: the card is filled from the text', async () => {
    await typeInIntentBox(page, `freeze ${member.name.toLowerCase()} 2 months injury`);
    await expect(intentCards(page).first()).toHaveAccessibleName('Freeze a subscription');
    await expect(card.getByLabel('Member')).toHaveValue(member.name);
    await expect(card.getByLabel('Length')).toHaveValue('2');
    await expect(card.getByLabel('Reason').locator('option:checked')).toHaveText('Injury');
    await expect(card.getByLabel('Start date')).toHaveValue(today);
    await shot('2-card-filled');
  });

  await test.step('intent-confirm: Confirm freezes the subscription', async () => {
    await card.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(card.getByText(new RegExp(`^Frozen from ${today} to .+\\. Back on .+\\.$`))).toBeVisible();
    await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
    await shot('3-card-confirmed');
    const freezes = freezesOf(member.subscriptionId);
    expect(freezes).toHaveLength(1);
    expect(freezes[0]).toMatchObject({ startsOn: today, months: 2, reason: 'injury' });
    await expect.poll(() => eventsSince(mark, TENANT, 'intent.').map((e) => e.action)).toEqual(['intent.dismissed', 'intent.confirmed']);

    // Second view: the member page.
    await page.goto(`/app/members/${member.memberId}`);
    await expect(page.getByText('Frozen').first()).toBeVisible();
    await shot('4-member-page');
    await testInfo.attach('db-intent.json', {
      body: JSON.stringify({ member, freezes, events: eventsSince(mark, TENANT, '') }, null, 2),
      contentType: 'application/json',
    });

    // Put it back through the member page.
    await page.getByRole('button', { name: 'Remove freeze' }).click();
    await expectMessage(page, /Freeze removed/);
  });

  await testInfo.attach('skipped.json', { body: JSON.stringify(skipped, null, 2), contentType: 'application/json' });
});
