import { and, eq, isNull } from 'drizzle-orm';
import { users } from '../schema';
import { type TenantScope, guardOne } from './scope';

/**
 * When the acting staff user acknowledged the intent box's first-use notice.
 * Null when they have not, and for a scope with no staff user of this tenant.
 */
export function intentNoticeAcknowledgedAt(scope: TenantScope): string | null {
  if (scope.actorId === null) return null;
  const row = guardOne(
    scope,
    'users',
    scope.db
      .select({ tenantId: users.tenantId, acknowledgedAt: users.intentNoticeAcknowledgedAt })
      .from(users)
      .where(and(eq(users.tenantId, scope.tenantId), eq(users.id, scope.actorId)))
      .get(),
  );
  return row?.acknowledgedAt ?? null;
}

/** Record the acting staff user's acknowledgement. The first one stands: it is when they were told. */
export function acknowledgeIntentNotice(scope: TenantScope, at: string): void {
  if (scope.actorId === null) return;
  scope.db
    .update(users)
    .set({ intentNoticeAcknowledgedAt: at })
    .where(
      and(eq(users.tenantId, scope.tenantId), eq(users.id, scope.actorId), isNull(users.intentNoticeAcknowledgedAt)),
    )
    .run();
}

/** The id of the tenant's first staff user with `role`, by id: a persona for a script that acts as staff. Null when it has none. */
export function firstStaffWithRole(scope: TenantScope, role: 'owner' | 'site_manager' | 'front_desk'): string | null {
  const row = guardOne(
    scope,
    'users',
    scope.db
      .select({ tenantId: users.tenantId, id: users.id })
      .from(users)
      .where(and(eq(users.tenantId, scope.tenantId), eq(users.role, role)))
      .orderBy(users.id)
      .get(),
  );
  return row?.id ?? null;
}
