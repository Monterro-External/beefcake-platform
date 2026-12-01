// spec: specs/intent-box.md
// seed: tests/e2e/seed.spec.ts

import { expect, recordEvidence } from '../evidence';
import type { Persona } from '../helpers';
import { intentBox, intentBoxFlagEvents, openAs, test } from './intent-box';

test.use(recordEvidence);

test.describe('Intent box on the tenant surface', { tag: ['@acceptance', '@intent-box'] }, () => {
  test.setTimeout(90_000);

  test('AS-21 The owner turns the intent box on and accepts both vendors', { tag: ['@happy', '@BCPLA-85'] }, async ({
    page,
    context,
    intentBox: arrange,
  }) => {
    let owner: Persona;

    await test.step('Given the intent box is off for Puls Träning', async () => {
      arrange.flag('Puls Träning', false);
    });

    await test.step('And the owner of Puls Träning is on Settings', async () => {
      owner = await openAs(page, context, 'owner', 'Puls Träning', '/app/settings');
      await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
      await expect(intentBox(page)).toHaveCount(0);
    });

    await test.step('When the owner turns on the intent box', async () => {
      await page.getByRole('button', { name: 'Turn on the intent box', exact: true }).click();
    });

    await test.step('Then Settings names TypeSafe in the United States and Grunden in Sweden as sub-processors', async () => {
      const vendors = page.getByRole('list', { name: 'Sub-processors' }).getByRole('listitem');
      await expect(vendors).toHaveText(['TypeSafe, processing in the United States', 'Grunden, processing in Sweden']);
      await expect(page.getByText('Both become sub-processors')).toBeVisible();
      // Naming them turns nothing on: the owner has not accepted yet.
      await expect(intentBox(page)).toHaveCount(0);
      expect(intentBoxFlagEvents(owner.tenantId)).toEqual([]);
    });

    await test.step('When the owner accepts', async () => {
      await page.getByRole('button', { name: 'Accept and turn on', exact: true }).click();
      await expect(page.getByText('The intent box is on.', { exact: true })).toBeVisible();
      // The acceptance is on record, by the owner, naming both vendors and where each processes.
      expect(intentBoxFlagEvents(owner.tenantId)).toEqual([
        {
          action: 'intent_box.accepted',
          actorId: owner.userId,
          payload: {
            sub_processors: [
              { name: 'TypeSafe', country: 'United States' },
              { name: 'Grunden', country: 'Sweden' },
            ],
          },
        },
        { action: 'settings.changed', actorId: owner.userId, payload: { flag: 'intent_box', enabled: true } },
      ]);
    });

    await test.step('Then the intent box is shown on the overview', async () => {
      await page.getByRole('link', { name: 'Overview', exact: true }).click();
      await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(intentBox(page)).toBeVisible();
    });
  });
});
