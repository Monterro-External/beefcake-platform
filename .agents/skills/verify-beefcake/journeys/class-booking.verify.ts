// Feature: features/class-booking.md (book-room, book-cancel, book-waitlist).
import { expect, test } from '@playwright/test';
import { classFor, expectMessage, memberLogin, signIn, withDb } from '../../../../tests/e2e/helpers';

const TENANT = 'Träningsverket Lund';

test('a member books a class, cancels it, and joins the waitlist of a full one', async ({ page, context }, testInfo) => {
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  const login = memberLogin(TENANT);
  const room = classFor(login.memberId, 'room');
  const full = classFor(login.memberId, 'full');
  const booking = (classId: string) =>
    withDb(
      (db) =>
        db
          .prepare('select status, position from bookings where class_id = ? and member_id = ?')
          .get(classId, login.memberId) as { status: string; position: number | null } | undefined,
    );
  const rows: Record<string, unknown> = { member: login, room, full };

  await signIn(context, login.userId);
  await page.goto('/me');
  await expect(page.getByRole('heading', { name: /^Hej / })).toBeVisible();

  await test.step('book-room', async () => {
    const row = page.locator(`tr[data-class-id="${room.classId}"]`);
    await expect(row).toBeVisible();
    // A rerun on the same data finds the row an earlier run cancelled; booking reuses it.
    expect([undefined, 'cancelled']).toContain(booking(room.classId)?.status);
    await shot('1-before-booking');
    await row.getByRole('button', { name: 'Book' }).click();
    await expect(row.getByText('Booked')).toBeVisible({ timeout: 15_000 });
    await shot('2-booked');
    rows.afterBook = booking(room.classId);
    expect(rows.afterBook).toEqual({ status: 'booked', position: null });
  });

  await test.step('book-cancel', async () => {
    const row = page.locator(`tr[data-class-id="${room.classId}"]`);
    await row.getByRole('button', { name: 'Cancel' }).click();
    await expect(row.getByRole('button', { name: /Book|Join waitlist/ })).toBeVisible({ timeout: 15_000 });
    await page.reload();
    await expect(page.locator(`tr[data-class-id="${room.classId}"]`).getByRole('button', { name: /Book|Join waitlist/ })).toBeVisible();
    await shot('3-cancelled-after-reload');
    rows.afterCancel = booking(room.classId);
    expect(booking(room.classId)?.status).toBe('cancelled');
    const event = withDb(
      (db) =>
        db
          .prepare(
            `select e.action from events e join bookings b on b.id = e.subject_id
              where e.action = 'booking.cancelled' and b.class_id = ? and b.member_id = ?`,
          )
          .pluck()
          .get(room.classId, login.memberId),
    );
    expect(event).toBe('booking.cancelled');
  });

  await test.step('book-waitlist', async () => {
    const row = page.locator(`tr[data-class-id="${full.classId}"]`);
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Join waitlist' }).click();
    await expectMessage(page, /Waiting/);
    await shot('4-waitlisted');
    const waitlisted = booking(full.classId);
    rows.afterWaitlist = waitlisted;
    expect(waitlisted?.status).toBe('waitlisted');
    expect(waitlisted?.position).toBeGreaterThanOrEqual(1);
  });

  await testInfo.attach('db-bookings.json', { body: JSON.stringify(rows, null, 2), contentType: 'application/json' });
});
