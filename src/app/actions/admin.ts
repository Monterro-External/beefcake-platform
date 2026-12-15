'use server';

/**
 * The one write Beefcake admin has: turning a feature flag on or off for a
 * tenant. Impersonation is read-only, but "turn this on for us" is a support
 * request that arrives daily, and doing it through a database console is worse
 * than doing it here where it is logged.
 */

import { revalidatePath } from 'next/cache';
import { adminScope, tenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { recordEvent } from '@/db/repositories/observability';
import { FEATURE_FLAGS, type FeatureFlag, flagKey } from '@/domain/tenant-settings';
import { hasOwnSwitch } from '@/domain/intent-opt-in';
import { clock } from '@/lib/clock';
import { getSession } from '@/lib/session';
import type { ActionResult } from './subscriptions';

export async function setTenantFlag(
  tenantId: string,
  flag: string,
  enabled: boolean,
): Promise<ActionResult> {
  const session = await getSession();
  if (!session.isBeefcakeStaff) {
    return { ok: false, message: 'Only Beefcake staff can change a tenant flag from admin.' };
  }
  // tenantScope throws on an empty id; a bad id from the client is a user error, not a bug.
  if (typeof tenantId !== 'string' || tenantId.length === 0) return { ok: false, message: 'No such tenant.' };
  if (!(FEATURE_FLAGS as readonly string[]).includes(flag)) {
    return { ok: false, message: `Unknown flag: ${flag}` };
  }
  // Turning the intent box on is the owner's acceptance of its sub-processors. Admin does not stand in for it.
  if (hasOwnSwitch(flag)) return { ok: false, message: `${flag} is turned on by the tenant's owner, in their Settings.` };

  const scope = tenantScope(tenantId, { actorId: session.user.id, actorRole: 'beefcake_admin' });
  const tenant = tenantsRepo.getTenant(scope);
  if (tenant === null) return { ok: false, message: 'No such tenant.' };

  const at = clock().now.toISOString();
  tenantsRepo.setSetting(scope, flagKey(flag as FeatureFlag), String(enabled), at);

  recordEvent(scope, {
    action: 'settings.changed',
    subjectType: 'flag',
    subjectId: flag,
    payload: { flag, enabled, changed_by: session.user.email, via: 'beefcake_admin' },
    at,
  });
  void adminScope({ actorId: session.user.id });

  revalidatePath('/admin', 'layout');
  revalidatePath('/app', 'layout');
  return { ok: true, message: `${flag} is now ${enabled ? 'on' : 'off'} for ${tenant.name}.` };
}
