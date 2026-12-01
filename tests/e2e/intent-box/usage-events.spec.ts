// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect } from '../evidence';
import { eventMark, eventsSince, expectAnswered, intentBox, intentCard, openAs, test, typeInIntentBox } from './intent-box';

// The intent box's usage events (BCPLA-97), beside what AS-1 and AS-7 read: a
// dismissal caused by leaving the page, a field corrected by hand, and a usage
// event the server refuses.

const TEXT = 'freeze sara lind 2 months injury';

test.describe('Usage events of the intent box', { tag: ['@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('leaving the page with an intent card open records it as dismissed', { tag: '@edge' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.flag('Puls Träning', true);
    const sara = arrange.member({ name: 'Sara Lind' });
    await openAs(page, context, 'front_desk', 'Puls Träning');
    const mark = eventMark();

    await typeInIntentBox(page, TEXT);
    await expect(intentCard(page, 'Freeze a subscription').getByRole('button', { name: 'Confirm', exact: true })).toBeEnabled();
    expect(eventsSince(mark, 'Puls Träning', 'intent.')).toEqual([]);

    // A full page load, as a reload or a link out of the tenant surface is: nothing waits for the event.
    await page.goto(`/app/members/${sara.memberId}`);
    await expect(page.getByRole('heading', { name: 'Sara Lind', exact: true })).toBeVisible();

    await expect.poll(() => eventsSince(mark, 'Puls Träning', 'intent.')).toHaveLength(1);
    const [usage] = eventsSince(mark, 'Puls Träning', 'intent.');
    expect(usage).toMatchObject({
      action: 'intent.dismissed',
      subjectId: 'freeze-subscription',
      payload: { intent_id: 'freeze-subscription' },
    });
    expect(usage?.payload.ms_shown).toBeGreaterThan(0);
  });

  test('a field set by hand before Confirm is counted as corrected', { tag: '@happy' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.flag('Puls Träning', true);
    arrange.member({ name: 'Sara Lind' });
    await openAs(page, context, 'front_desk', 'Puls Träning');
    const mark = eventMark();
    const card = intentCard(page, 'Freeze a subscription');

    // Two keystrokes with a pause between them, then a pause before Confirm.
    await typeInIntentBox(page, 'freeze sara lind');
    await typeInIntentBox(page, TEXT);
    await card.getByLabel('Length').fill('1');
    await expectAnswered(page);
    await expect(card.getByLabel('Length')).toHaveValue('1');
    await card.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(card.getByText(/^Frozen from /)).toBeVisible();

    await expect.poll(() => eventsSince(mark, 'Puls Träning', 'intent.')).toHaveLength(1);
    expect(eventsSince(mark, 'Puls Träning', 'intent.')[0]).toMatchObject({
      action: 'intent.confirmed',
      payload: { intent_id: 'freeze-subscription', pauses: 2, fields_corrected: 1 },
    });
  });

  test('a suggestion accepted before Confirm is not counted as corrected', { tag: '@edge' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    const knee = 'freeze sara lind 2 months knee';
    arrange.flag('Puls Träning', true);
    arrange.member({ name: 'Sara Lind' });
    await arrange.fake({
      answers: [
        { text: knee, decide: { 'freeze-subscription.reason': { Injury: 0.6 }, 'freeze-subscription.reason.mentioned': 0.9 } },
      ],
    });
    await openAs(page, context, 'front_desk', 'Puls Träning');
    const mark = eventMark();
    const card = intentCard(page, 'Freeze a subscription');

    await typeInIntentBox(page, knee);
    await card.getByRole('button', { name: 'Accept Injury', exact: true }).click();
    await expectAnswered(page);
    await card.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(card.getByText(/^Frozen from /)).toBeVisible();

    await expect.poll(() => eventsSince(mark, 'Puls Träning', 'intent.')).toHaveLength(1);
    expect(eventsSince(mark, 'Puls Träning', 'intent.')[0]).toMatchObject({
      action: 'intent.confirmed',
      payload: { intent_id: 'freeze-subscription', fields_corrected: 0 },
    });
  });

  test('a usage event with counts out of bounds, or for an intent the role may not do, is refused', { tag: '@negative' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.flag('Puls Träning', true);
    await openAs(page, context, 'front_desk', 'Puls Träning');
    await expect(intentBox(page)).toBeVisible();
    const mark = eventMark();
    const send = (data: unknown) => page.request.post('/app/intent/usage', { data });

    expect((await send({ event: 'dismissed', intentId: 'freeze-subscription', msShown: -5 })).status()).toBe(400);
    expect((await send({ event: 'dismissed', intentId: 'freeze-subscription', msShown: 1.5 })).status()).toBe(400);
    expect(
      (await send({ event: 'confirmed', intentId: 'freeze-subscription', msToConfirm: 10, pauses: 1e9, fieldsCorrected: 0 })).status(),
    ).toBe(400);
    // Change a setting is the owner's: front desk gets no such intent card, so cannot have dismissed one.
    expect((await send({ event: 'dismissed', intentId: 'change-setting', msShown: 10 })).status()).toBe(403);
    // A form on another site posting with the staff user's cookies.
    const forged = await page.request.post('/app/intent/usage', {
      data: { event: 'dismissed', intentId: 'freeze-subscription', msShown: 10 },
      headers: { origin: 'https://evil.example' },
    });
    expect(forged.status()).toBe(403);
    // The same forgery against the ask would spend the tenant's daily cap.
    const forgedAsk = await page.request.post('/app/intent/ask', {
      data: { text: 'freeze sara' },
      headers: { origin: 'https://evil.example' },
    });
    expect(forgedAsk.status()).toBe(403);
    expect(await forgedAsk.json()).toEqual({ error: 'Cross-site request refused' });
    expect(eventsSince(mark, 'Puls Träning', 'intent.')).toEqual([]);

    // The same request within bounds is taken, which shows the refusals above were about the body.
    expect((await send({ event: 'dismissed', intentId: 'freeze-subscription', msShown: 10 })).status()).toBe(204);
    expect(eventsSince(mark, 'Puls Träning', 'intent.').map((event) => event.payload)).toEqual([
      { intent_id: 'freeze-subscription', ms_shown: 10 },
    ]);
  });
});
