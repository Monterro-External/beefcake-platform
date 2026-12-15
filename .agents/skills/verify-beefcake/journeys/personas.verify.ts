// Feature: features/personas.md (persona-switch, persona-per-surface, persona-default).
import { expect, test } from '@playwright/test';
import { personaFor, signIn, withDb } from '../../../../tests/e2e/helpers';

const nameOf = (userId: string) =>
  withDb((db) => db.prepare('select name from users where id = ?').pluck().get(userId) as string);

test('a persona chosen on one surface stays there, and an empty surface gets a default', async ({ page, context }, testInfo) => {
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  const owner = personaFor('owner', 'Puls Träning');
  const ownerName = nameOf(owner.userId);
  // The switcher offers one member per tenant, the first by name.
  const memberName = withDb(
    (db) =>
      db
        .prepare(
          `select u.name from users u join tenants t on t.id = u.tenant_id
            where u.role = 'member' and t.name = 'Puls Träning' order by u.name limit 1`,
        )
        .pluck()
        .get() as string,
  );

  await test.step('persona-switch: the owner on /me picks a member in "Acting as"', async () => {
    await signIn(context, owner.userId);
    await page.goto('/me');
    await expect(page.getByText('Not signed in as a member')).toBeVisible();
    await shot('1-me-as-owner');
    await page.getByLabel('Acting as').selectOption({ label: `${memberName} (member)` });
    await expect(page.getByRole('banner').getByText(`${memberName} · Member`)).toBeVisible({ timeout: 15_000 });
    await shot('2-me-as-member');
  });

  await test.step('persona-per-surface: /app is still the owner, /me still the member', async () => {
    await page.goto('/app');
    await expect(page.getByRole('banner').getByText(`${ownerName} · Owner`)).toBeVisible();
    await shot('3-app-still-owner');
    await page.goto('/me');
    await expect(page.getByRole('banner').getByText(`${memberName} · Member`)).toBeVisible();
    const cookies = (await context.cookies()).filter((c) => c.name === 'beefcake_dev_persona');
    await testInfo.attach('persona-cookies.json', {
      body: JSON.stringify(cookies.map(({ path, value }) => ({ path, value })), null, 2),
      contentType: 'application/json',
    });
    // One cookie per surface path, and /me's differs from /app's.
    const byPath = new Map(cookies.map((c) => [c.path, c.value]));
    expect(byPath.get('/app')).toBe(owner.userId);
    expect(byPath.get('/me')).not.toBe(owner.userId);
  });

  await test.step('persona-default: with no cookie each surface lands on someone who belongs there', async () => {
    await context.clearCookies();
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'Tenants' })).toBeVisible();
    await shot('4-admin-default');
    await page.goto('/me');
    await expect(page.getByRole('heading', { name: /^Hej / })).toBeVisible();
    await shot('5-me-default');
    await page.goto('/app');
    await expect(page.getByRole('banner').getByText(/ · Owner$/)).toBeVisible();
    await shot('6-app-default');
  });
});
