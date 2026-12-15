// Feature: features/membership-freeze.md (freeze-member-page, freeze-remove).
// The front desk at Puls Träning freezes a clean member from their page, sees
// it on screen and in the freezes table, then removes it again.
import { expect, test } from '@playwright/test';
import { cleanMember, expectMessage, personaFor, seededToday, signIn, withDb } from '../../../../tests/e2e/helpers';

test('front desk freezes a membership from the member page and removes it', async ({ page, context }, testInfo) => {
  const persona = personaFor('front_desk', 'Puls Träning');
  await signIn(context, persona.userId);
  const member = cleanMember(persona.tenantId);
  const today = seededToday();
  const freezes = () =>
    withDb(
      (db) =>
        db
          .prepare('select starts_on as startsOn, ends_on as endsOn, months from freezes where subscription_id = ? order by created_at')
          .all(member.subscriptionId) as { startsOn: string; endsOn: string; months: number }[],
    );
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });

  await page.goto(`/app/members/${member.memberId}`);
  await expect(page.getByRole('banner').getByText(/ · Front desk$/)).toBeVisible();
  await expect(page.getByRole('heading', { name: member.name })).toBeVisible();
  expect(freezes()).toEqual([]);
  await shot('1-before');

  await page.getByLabel('From').fill(today);
  await page.getByRole('button', { name: 'Freeze membership' }).click();
  await expectMessage(page, /Frozen from .* Back on/);
  await shot('2-frozen-message');

  const stored = freezes();
  expect(stored).toHaveLength(1);
  expect(stored[0]?.startsOn).toBe(today);

  // A second view: the page read fresh from the server.
  await page.reload();
  await expect(page.getByText('Frozen').first()).toBeVisible();
  await shot('3-frozen-after-reload');

  await page.getByRole('button', { name: 'Remove freeze' }).click();
  await expectMessage(page, /Freeze removed/);
  await shot('4-removed');
  expect(freezes()).toEqual([{ startsOn: today, endsOn: today, months: stored[0]?.months }]);

  await testInfo.attach('db-freezes.json', {
    body: JSON.stringify({ member, today, afterFreeze: stored, afterRemove: freezes() }, null, 2),
    contentType: 'application/json',
  });
});
