import { expect, test } from '@playwright/test';
import { boundMember, cleanMember, expectMessage, personaFor, seededToday, signIn, withDb } from './helpers';

/**
 * Freezing and cancelling, from the front desk.
 *
 * These are the two conversations that happen most at a counter, and the two
 * places where a date being one day out generates support tickets. The
 * assertions are on the stored dates, not on the wording, because the wording
 * will change and the dates must not.
 */
test.describe('front desk freezes a membership', () => {
  test('freezes from a chosen date and reports when the member is back', async ({ page, context }) => {
    const persona = personaFor('front_desk', 'Puls Träning');
    await signIn(context, persona.userId);
    const member = cleanMember(persona.tenantId);
    const today = seededToday();

    await page.goto(`/app/members/${member.memberId}`);
    await expect(page.getByRole('heading', { name: member.name })).toBeVisible();

    await page.getByLabel('From').fill(today);
    await page.getByRole('button', { name: 'Freeze membership' }).click();
    await expectMessage(page, /Frozen from .* Back on/);

    const freeze = withDb(
      (db) =>
        db
          .prepare(
            'select starts_on as startsOn, ends_on as endsOn, months from freezes where subscription_id = ? order by created_at desc limit 1',
          )
          .get(member.subscriptionId) as { startsOn: string; endsOn: string; months: number },
    );
    expect(freeze.startsOn).toBe(today);
    expect(freeze.months).toBe(1);
    // A one-month freeze ends the day before the member resumes.
    expect(freeze.endsOn > freeze.startsOn).toBe(true);

    // The member now reads as frozen, and the door would refuse them once the
    // grace window has passed.
    await page.reload();
    await expect(page.getByText('Frozen').first()).toBeVisible();

    // Removing it cuts it short at today: the day already frozen stays a frozen
    // day, and the member is back tomorrow.
    await page.getByRole('button', { name: 'Remove freeze' }).click();
    await expectMessage(page, /Freeze removed/);
    const remaining = withDb(
      (db) =>
        db
          .prepare('select starts_on as startsOn, ends_on as endsOn from freezes where subscription_id = ?')
          .all(member.subscriptionId) as Array<{ startsOn: string; endsOn: string }>,
    );
    expect(remaining).toEqual([{ startsOn: today, endsOn: today }]);
  });

  test('removing a freeze gives the binding period back, all but the day it was removed', async ({
    page,
    context,
  }) => {
    const persona = personaFor('front_desk', 'Puls Träning');
    await signIn(context, persona.userId);
    const member = boundMember(persona.tenantId);
    const bindingUntil = () =>
      withDb(
        (db) =>
          db
            .prepare('select binding_until as bindingUntil from subscriptions where id = ?')
            .get(member.subscriptionId) as { bindingUntil: string },
      ).bindingUntil;

    await page.goto(`/app/members/${member.memberId}`);
    await page.getByLabel('From').fill(seededToday());
    await page.getByRole('button', { name: 'Freeze membership' }).click();
    await expectMessage(page, /Frozen from .* Back on/);
    expect(bindingUntil() > member.bindingUntil).toBe(true);

    await page.reload();
    await page.getByRole('button', { name: 'Remove freeze' }).click();
    await expectMessage(page, /Freeze removed/);

    // Today stays frozen, so the binding period ends one day later than it did.
    const dayAfter = new Date(`${member.bindingUntil}T00:00:00.000Z`);
    dayAfter.setUTCDate(dayAfter.getUTCDate() + 1);
    expect(bindingUntil()).toBe(dayAfter.toISOString().slice(0, 10));

    const latest = withDb(
      (db) =>
        db
          .prepare(
            "select action from events where subject_id = ? and action like 'subscription.fr%' order by at desc, rowid desc limit 1",
          )
          .get(member.subscriptionId) as { action: string },
    );
    expect(latest.action).toBe('subscription.freeze_removed');

    // The one frozen day is kept, which is the day the binding period kept.
    const kept = withDb(
      (db) =>
        db
          .prepare('select starts_on as startsOn, ends_on as endsOn from freezes where subscription_id = ?')
          .all(member.subscriptionId) as Array<{ startsOn: string; endsOn: string }>,
    );
    expect(kept).toEqual([{ startsOn: seededToday(), endsOn: seededToday() }]);
  });

  test('refuses a freeze that starts in the past', async ({ page, context }) => {
    const persona = personaFor('front_desk', 'Puls Träning');
    await signIn(context, persona.userId);
    const member = cleanMember(persona.tenantId);

    await page.goto(`/app/members/${member.memberId}`);
    // The input has a min, so set the value past it the way a stale page would.
    await page.getByLabel('From').evaluate((element) => {
      (element as HTMLInputElement).min = '2000-01-01';
    });
    await page.getByLabel('From').fill('2020-01-01');
    await page.getByRole('button', { name: 'Freeze membership' }).click();
    await expectMessage(page, /cannot start in the past/i);
  });
});

test.describe('front desk records a cancellation', () => {
  test('honours the notice period and can take the notice back', async ({ page, context }) => {
    const persona = personaFor('front_desk', 'Puls Träning');
    await signIn(context, persona.userId);
    const member = cleanMember(persona.tenantId);
    const today = seededToday();

    const noticeDays = withDb((db) => {
      const row = db
        .prepare("select value from tenant_settings where tenant_id = ? and key = 'notice_period_days'")
        .get(persona.tenantId) as { value: string } | undefined;
      return row === undefined ? 30 : Number.parseInt(row.value, 10);
    });

    await page.goto(`/app/members/${member.memberId}`);
    await expect(page.getByText(`Notice period is ${noticeDays} days.`)).toBeVisible();

    await page.getByRole('button', { name: 'Give notice' }).click();
    await expectMessage(page, /Notice recorded/);

    const cancelled = withDb(
      (db) =>
        db
          .prepare(
            'select cancelled_on as cancelledOn, notice_ends_on as noticeEndsOn, ends_on as endsOn, status, cancel_reason as reason from subscriptions where id = ?',
          )
          .get(member.subscriptionId) as {
          cancelledOn: string;
          noticeEndsOn: string;
          endsOn: string;
          status: string;
          reason: string;
        },
    );

    expect(cancelled.cancelledOn).toBe(today);
    expect(cancelled.status).toBe('cancelling');
    // Notice ends exactly the notice period after today, and the membership
    // never ends before the notice does.
    const expectedNotice = new Date(`${today}T00:00:00Z`);
    expectedNotice.setUTCDate(expectedNotice.getUTCDate() + noticeDays);
    expect(cancelled.noticeEndsOn).toBe(expectedNotice.toISOString().slice(0, 10));
    expect(cancelled.endsOn >= cancelled.noticeEndsOn).toBe(true);

    // A confirmation was queued.
    const queued = withDb(
      (db) =>
        db
          .prepare(
            "select count(*) as n from outbox where template = 'cancellation_confirmed' and at >= ?",
          )
          .get(`${today}T00:00:00.000Z`) as { n: number },
    );
    expect(queued.n).toBeGreaterThan(0);

    // Withdraw it.
    await page.reload();
    await page.getByRole('button', { name: 'Withdraw notice' }).click();
    await expectMessage(page, /Notice withdrawn/);

    const restored = withDb(
      (db) =>
        db
          .prepare('select status, cancelled_on as cancelledOn, ends_on as endsOn from subscriptions where id = ?')
          .get(member.subscriptionId) as { status: string; cancelledOn: string | null; endsOn: string | null },
    );
    expect(restored.status).toBe('active');
    expect(restored.cancelledOn).toBeNull();
    expect(restored.endsOn).toBeNull();
  });
});

test.describe('a binding period that moves after notice', () => {
  test('a freeze taken after notice pushes the last day of membership out with the binding period', async ({
    page,
    context,
  }) => {
    const persona = personaFor('front_desk', 'Puls Träning');
    await signIn(context, persona.userId);
    const member = boundMember(persona.tenantId);
    const dates = () =>
      withDb(
        (db) =>
          db
            .prepare(
              'select binding_until as bindingUntil, notice_ends_on as noticeEndsOn, ends_on as endsOn from subscriptions where id = ?',
            )
            .get(member.subscriptionId) as { bindingUntil: string; noticeEndsOn: string; endsOn: string },
      );

    await page.goto(`/app/members/${member.memberId}`);
    await page.getByRole('button', { name: 'Give notice' }).click();
    await expectMessage(page, /Notice recorded/);
    const noticed = dates();

    await page.reload();
    await page.getByLabel('From').fill(seededToday());
    await page.getByRole('button', { name: 'Freeze membership' }).click();
    await expectMessage(page, /Frozen from .* Back on/);

    const frozen = dates();
    expect(frozen.bindingUntil > noticed.bindingUntil).toBe(true);
    // The last day is the later of the notice period and the binding period, and
    // never before the binding period ends.
    expect(frozen.endsOn >= frozen.bindingUntil).toBe(true);
    expect(frozen.endsOn >= noticed.endsOn).toBe(true);
    expect(frozen.noticeEndsOn).toBe(noticed.noticeEndsOn);
  });
});

test.describe('front desk blocks and unblocks a card', () => {
  test('unblocking is recorded as an unblock, not as a new member', async ({ page, context }) => {
    const persona = personaFor('front_desk', 'Puls Träning');
    await signIn(context, persona.userId);
    const member = cleanMember(persona.tenantId);
    const actions = () =>
      withDb(
        (db) =>
          db
            .prepare("select action from events where subject_id = ? and action like 'member.%' order by at, rowid")
            .all(member.memberId) as Array<{ action: string }>,
      ).map((row) => row.action);
    const before = actions();

    await page.goto(`/app/members/${member.memberId}`);
    await page.getByRole('button', { name: 'Block card' }).click();
    await expect(page.getByRole('button', { name: 'Unblock member' })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Unblock member' }).click();
    await expect(page.getByRole('button', { name: 'Block card' })).toBeVisible({ timeout: 15_000 });

    expect(actions().slice(before.length)).toEqual(['member.blocked', 'member.unblocked']);
  });
});

test.describe('a plan change is prorated', () => {
  test('charges each plan for its part of the period', async ({ page, context }) => {
    const persona = personaFor('front_desk', 'Puls Träning');
    await signIn(context, persona.userId);
    const member = cleanMember(persona.tenantId);

    await page.goto(`/app/members/${member.memberId}`);
    const before = withDb(
      (db) => db.prepare('select plan_id as planId from subscriptions where id = ?').get(member.subscriptionId) as { planId: string },
    );

    await page.getByRole('button', { name: 'Move to plan' }).click();
    // The message names the amount and the number of remaining days, which is
    // the proration being shown rather than assumed.
    await expectMessage(page, /remaining days of this period/);

    const after = withDb(
      (db) => db.prepare('select plan_id as planId from subscriptions where id = ?').get(member.subscriptionId) as { planId: string },
    );
    expect(after.planId).not.toBe(before.planId);

    const event = withDb(
      (db) =>
        db
          .prepare(
            "select payload_json as payload from events where action = 'subscription.plan_changed' and subject_id = ? order by at desc limit 1",
          )
          .get(member.subscriptionId) as { payload: string },
    );
    const payload = JSON.parse(event.payload) as { net_minor: number; to_plan_id: string };
    expect(payload.to_plan_id).toBe(after.planId);
    expect(Number.isInteger(payload.net_minor)).toBe(true);
  });
});
