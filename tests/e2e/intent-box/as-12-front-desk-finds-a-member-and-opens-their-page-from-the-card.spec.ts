// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import { type ArrangedMember, intentBox, intentCard, intentCards, onTopic, openAs, test, typeInIntentBox } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-12 Front desk finds a member and opens their page from the card', { tag: ['@happy', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    let sara: ArrangedMember;

    await test.step('Given the intent box is on for Puls Träning', async () => {
      arrange.flag('Puls Träning', true);
    });

    await test.step('And Sara Lind is a member of Puls Träning', async () => {
      sara = arrange.member({ name: 'Sara Lind' });
    });

    await test.step('And the front desk at Puls Träning is on the overview', async () => {
      // The fake engine's on-topic check is word overlap, and "find sara lind" shares no word with it.
      await arrange.fake(onTopic('find sara lind'));
      await openAs(page, context, 'front_desk', 'Puls Träning');
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });

    await test.step('When the front desk types "find sara lind" in the intent box', async () => {
      await typeInIntentBox(page, 'find sara lind');
    });

    const card = intentCard(page, 'Find a member');

    await test.step('Then the Find a member card lists Sara Lind', async () => {
      await expect(intentCards(page).first()).toHaveAccessibleName('Find a member');
      await expect(card.getByRole('heading', { name: 'Members', exact: true })).toBeVisible();
      await expect(card.getByText(/members? match(es)? "sara lind"/)).toBeVisible();
      const row = card.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Sara Lind', exact: true }) });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(`${sara.siteName}, ${sara.email}`);
      // A know card answers; there is nothing to confirm.
      await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
    });

    await test.step('When the front desk opens Sara Lind from the card', async () => {
      await card.getByRole('link', { name: 'Sara Lind', exact: true }).click();
    });

    await test.step("Then Sara Lind's member page is shown", async () => {
      await expect(page).toHaveURL(new RegExp(`/app/members/${sara.memberId}$`));
      await expect(page.getByRole('heading', { level: 1, name: 'Sara Lind', exact: true })).toBeVisible();
      await expect(page.getByText(sara.email)).toBeVisible();
      // The cards do not lie over the page that was asked for.
      await expect(page.getByRole('region', { name: 'Intent cards' })).toHaveCount(0);
      await expect(intentBox(page)).toHaveValue('');
    });
  });
});
