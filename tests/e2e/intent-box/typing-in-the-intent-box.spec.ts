// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect } from '../evidence';
import { expectAnswered, freezesOf, intentBox, intentCard, intentCards, openAs, test, typeInIntentBox } from './intent-box';

// How the box behaves while staff type (BCPLA-90), beside the acceptance
// scenarios AS-7 and AS-19: stages run backwards from the box's memory, and an
// ask that never answers is given up after 10 seconds.

const ASK = '**/app/intent/ask';
const GAVE_UP = /No answer after 10 seconds/;

// No Spec tag: these are not scenarios of the Spec, and the PR evidence job
// expects a video and a timeline from every test it finds under a Spec's tag.
test.describe('Typing in the intent box', { tag: ['@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('deleting text runs the stages backwards, at once and without asking again', { tag: '@edge' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.flag('Puls Träning', true);
    arrange.member({ name: 'Sara Lind' });
    await openAs(page, context, 'front_desk', 'Puls Träning');

    const asked: string[] = [];
    page.on('request', (request) => {
      if (request.url().endsWith('/app/intent/ask')) asked.push((request.postDataJSON() as { text: string }).text);
    });
    const card = intentCard(page, 'Freeze a subscription');

    await typeInIntentBox(page, 'freeze sara lind');
    await expect(card.getByLabel('Member')).toHaveValue('Sara Lind');
    await expect(card.getByLabel('Length')).toHaveValue('');
    await typeInIntentBox(page, 'freeze sara lind 2 months injury');
    await expect(card.getByLabel('Length')).toHaveValue('2');
    await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toBeEnabled();
    expect(asked).toEqual(['freeze sara lind', 'freeze sara lind 2 months injury']);

    // Back to text typed before: its fields empty again and Confirm waits, with no new ask.
    await intentBox(page).fill('freeze sara lind');
    await expect(card.getByLabel('Length')).toHaveValue('');
    await expect(card.getByLabel('Member')).toHaveValue('Sara Lind');
    await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toBeDisabled();
    await expectAnswered(page);
    // Longer than the 200 ms pause after which new text is asked about.
    await page.waitForTimeout(600);
    expect(asked).toHaveLength(2);
  });

  test('Confirm waits for the answer to a field just edited, never confirming the value it replaced', { tag: '@edge' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.flag('Puls Träning', true);
    arrange.member({ name: 'Sara Lind' });
    await openAs(page, context, 'front_desk', 'Puls Träning');
    const card = intentCard(page, 'Freeze a subscription');
    const confirm = card.getByRole('button', { name: 'Confirm', exact: true });

    await typeInIntentBox(page, 'freeze sara lind 2 months injury');
    await expect(card.getByLabel('Length')).toHaveValue('2');
    await expect(confirm).toBeEnabled();

    // The answer for the edit takes a while: until it is in, the card still holds the 2 months.
    await arrange.fake({ slowMs: 2_000 });
    await card.getByLabel('Length').fill('3');
    await expect(card.getByLabel('Length')).toHaveValue('3');
    await expect(confirm).toBeDisabled();
    await expectAnswered(page);
    await expect(card.getByText(/frozen from .* to /)).toBeVisible();
    await expect(confirm).toBeEnabled();
  });

  test('an ask with no answer after 10 seconds is given up, and the box says so', { tag: '@error' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.flag('Puls Träning', true);
    await page.clock.install();
    await openAs(page, context, 'front_desk', 'Puls Träning');
    // The intent engine never answers.
    await page.route(ASK, () => {});

    const sent = page.waitForRequest(ASK);
    await intentBox(page).fill('freeze a subscription');
    await page.clock.runFor(300);
    await sent;
    await page.clock.runFor(9_000);
    await expect(page.getByRole('status', { name: 'Working it out' }).first()).toBeVisible();
    await expect(page.getByText(GAVE_UP)).toHaveCount(0);

    await page.clock.runFor(1_500);
    await expect(page.getByText(GAVE_UP)).toBeVisible();
    await expect(page.getByRole('status', { name: 'Working it out' })).toHaveCount(0);
    // Giving up is not an outage: the box stays, and new text is a new ask.
    await expect(intentBox(page)).toBeVisible();
    await intentBox(page).fill('freeze a subscription now');
    await expect(page.getByText(GAVE_UP)).toHaveCount(0);

    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('while the answer is on its way the card shows the predicted area over skeleton rows', { tag: '@edge' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.flag('Puls Träning', true);
    await arrange.fake({ slowMs: 3_000 });
    // Change a setting is the owner's.
    await openAs(page, context, 'owner', 'Puls Träning');

    await intentBox(page).fill('change a sett');
    // Before any answer: the area of the intent the completion predicts, and skeleton rows.
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await expect(page.getByRole('status', { name: 'Working it out' }).first()).toBeVisible();
    await expect(intentCard(page, 'Change a setting')).toHaveCount(0);
  });
  test('a Confirm answered after the text was cleared shows no card, even when the same text is typed again', { tag: '@edge' }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    arrange.flag('Puls Träning', true);
    const sara = arrange.member({ name: 'Sara Lind' });
    await openAs(page, context, 'front_desk', 'Puls Träning');
    const phrase = 'freeze sara lind 2 months injury';
    const card = intentCard(page, 'Freeze a subscription');

    // Hold Confirm's server action until the text has been cleared and typed again.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let confirmSent = false;
    await page.route('**/app**', async (route) => {
      if (route.request().method() === 'POST' && route.request().headers()['next-action'] !== undefined) {
        confirmSent = true;
        await held;
      }
      await route.continue();
    });

    await typeInIntentBox(page, phrase);
    await card.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect.poll(() => confirmSent).toBe(true);

    // Cleared while Confirm is on its way: every card closes.
    await intentBox(page).fill('');
    await expect(intentCards(page)).toHaveCount(0);
    // The same text again: a fresh card, not the one Confirm was pressed on.
    await typeInIntentBox(page, phrase);
    await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toBeVisible();

    release();
    // The late answer is saved, as Confirm was pressed, but never shown as this
    // card's result: the box asks again and the fresh answer sees the freeze.
    await expect.poll(() => freezesOf(sara.subscriptionId).length).toBe(1);
    await expect(card.getByText('The member already has a freeze covering those dates.')).toBeVisible();
    await expect(card.getByText(/^Frozen from /)).toHaveCount(0);
  });
});
