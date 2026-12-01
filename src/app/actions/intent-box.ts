'use server';

/**
 * Switching the intent box on, and a staff user's acknowledgement of its
 * first-use notice.
 *
 * The intent box sends what staff type to two model vendors. The owner turns
 * it on in Settings by accepting both as sub-processors, which is recorded as
 * an event; each staff user acknowledges once, before their first ask, that
 * their text goes there. The rules are in `src/domain/intent-opt-in.ts`.
 */

import { revalidatePath } from 'next/cache';
import { switchIntentBox as setIntentBoxFlagAndRecordAcceptance } from '@/app/(tenant)/app/_intent/opt-in';
import * as usersRepo from '@/db/repositories/users';
import { subProcessorsWithCountries } from '@/domain/intent-opt-in';
import { clock } from '@/lib/clock';
import { can, getSession, tenantScopeFor } from '@/lib/session';
import type { ActionResult } from './subscriptions';

const NOT_ALLOWED: ActionResult = { ok: false, message: 'Only the owner can turn the intent box on or off.' };

/** Turn the intent box on or off for the owner's tenant. `accepted` names the sub-processors accepted on screen. */
export async function switchIntentBox(enabled: boolean, accepted: string[]): Promise<ActionResult> {
  const session = await getSession();
  // Impersonating Beefcake staff never write, and neither does a tenant-less session.
  if (session.isBeefcakeStaff || session.tenant === null || !can(session, 'settings.write')) return NOT_ALLOWED;
  if (typeof enabled !== 'boolean' || !Array.isArray(accepted) || accepted.some((name) => typeof name !== 'string')) {
    return { ok: false, message: 'That is not a valid choice.' };
  }

  const result = setIntentBoxFlagAndRecordAcceptance(tenantScopeFor(session), {
    segment: session.tenant.segment,
    enabled,
    accepted,
    at: clock().now.toISOString(),
  });
  if (result.ok) revalidatePath('/app', 'layout');
  return result;
}

/** The signed-in staff user has read the first-use notice. After this their asks are sent. */
export async function acknowledgeIntentNotice(): Promise<ActionResult> {
  const session = await getSession();
  if (session.isBeefcakeStaff || session.tenant === null || !can(session, 'intent_box.use')) {
    return { ok: false, message: 'Only tenant staff can use the intent box, so nothing was sent.' };
  }
  usersRepo.acknowledgeIntentNotice(tenantScopeFor(session), clock().now.toISOString());
  revalidatePath('/app', 'layout');
  return {
    ok: true,
    message: `Notice acknowledged. What you type in the intent box now goes to ${subProcessorsWithCountries()}.`,
  };
}
