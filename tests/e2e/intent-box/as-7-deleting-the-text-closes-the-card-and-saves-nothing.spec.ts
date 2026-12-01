// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import {
  type ArrangedMember,
  eventMark,
  eventsSince,
  expectAnswered,
  freezesOf,
  freezesTable,
  intentBox,
  intentCard,
  openAs,
  test,
  typeInIntentBox,
} from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-7 Deleting the text closes the card and saves nothing', { tag: ['@negative', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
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

    await test.step('And the front desk at Puls Träning has typed "freeze sara lind 2 months injury" in the intent box', async () => {
      frontDesk = (await openAs(page, context, 'front_desk', 'Puls Träning')).userId;
      mark = eventMark();
      await typeInIntentBox(page, 'freeze sara lind 2 months injury');
      // The card is complete: one press of Confirm would have frozen the subscription.
      const card = intentCard(page, 'Freeze a subscription');
      await expect(card.getByLabel('Member')).toHaveValue('Sara Lind');
      await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toBeEnabled();
    });

    await test.step('When the front desk deletes all the text in the intent box', async () => {
      await intentBox(page).press('ControlOrMeta+a');
      await intentBox(page).press('Backspace');
      await expect(intentBox(page)).toHaveValue('');
    });

    await test.step('Then no intent card is shown', async () => {
      await expectAnswered(page);
      await expect(page.getByRole('region', { name: 'Intent cards' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);

      // The intent card that closed without Confirm is recorded as a usage event, and nothing else is.
      await expect.poll(() => eventsSince(mark, 'Puls Träning', 'intent.')).toHaveLength(1);
      const [usage] = eventsSince(mark, 'Puls Träning', 'intent.');
      expect(usage).toMatchObject({
        action: 'intent.dismissed',
        actorId: frontDesk,
        subjectType: 'intent',
        subjectId: 'freeze-subscription',
        payload: { intent_id: 'freeze-subscription' },
      });
      expect(Object.keys(usage?.payload ?? {}).sort()).toEqual(['intent_id', 'ms_shown']);
      expect(usage?.payload.ms_shown).toBeGreaterThan(0);
      expect(usage?.payload.ms_shown).toBeLessThan(90_000);
    });

    await test.step("And Sara Lind's member page shows no freeze", async () => {
      // Leaving the page with nothing confirmed saves nothing either.
      await page.goto(`/app/members/${sara.memberId}`);
      await expect(page.getByRole('heading', { name: 'Sara Lind', exact: true })).toBeVisible();
      await expect(freezesTable(page).getByText('Never frozen')).toBeVisible();
      expect(freezesOf(sara.subscriptionId)).toEqual([]);
      // Already closed, so leaving the page dismisses nothing more; and no event says anything was done.
      expect(eventsSince(mark, 'Puls Träning', 'intent.').map((event) => event.action)).toEqual(['intent.dismissed']);
      expect(eventsSince(mark, 'Puls Träning', 'subscription.').filter((event) => event.subjectId === sara.subscriptionId)).toEqual([]);
    });
  });
});
