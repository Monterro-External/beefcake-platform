import type { NavItem } from '@/components/layout/shell';
import type { Permission } from '@/lib/session';

/** A nav item with the permission it needs; none when every staff role sees it. */
export type TenantNavItem = NavItem & { readonly needs?: Permission };

// Stub: the nav moves here from layout.tsx in the next commit.
export const TENANT_NAV: readonly TenantNavItem[] = [];
