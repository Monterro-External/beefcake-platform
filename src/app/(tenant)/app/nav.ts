/**
 * The tenant app's navigation, per item, with the permission it needs. Front
 * desk does not get a Payments tab they will only be told off for opening.
 *
 * The intent box's view map (`VIEW_MAP`) says the same of each page; a unit
 * test holds the two to the same path, name and permission.
 */

import type { NavItem } from '@/components/layout/shell';
import type { Permission } from '@/lib/session';

/** A nav item with the permission it needs; none when every staff role sees it. */
export type TenantNavItem = NavItem & { readonly needs?: Permission };

export const TENANT_NAV: readonly TenantNavItem[] = [
  { href: '/app', label: 'Overview' },
  { href: '/app/members', label: 'Members', needs: 'members.read' },
  { href: '/app/classes', label: 'Classes' },
  { href: '/app/payments', label: 'Payments', needs: 'payments.read' },
  { href: '/app/access', label: 'Access', needs: 'access.read' },
  { href: '/app/reports', label: 'Reports', needs: 'reports.read' },
  { href: '/app/settings', label: 'Settings', needs: 'settings.read' },
];
