/**
 * The view map and the tenant nav say the same thing about every page the nav
 * shows (BCPLA-112): the same path, the nav's label as the view's name and the
 * nav's permission as the view's. The intent box's view-link gate and the menu
 * then cannot disagree on which role may open a page.
 */

import { describe, expect, it } from 'vitest';
import { TENANT_NAV, type TenantNavItem } from '@/app/(tenant)/app/nav';
import { type ViewEntry, INTENT_AREAS, VIEW_MAP } from '@/domain/intent-catalogue';

/** A page the nav lists: the surface root or one step under it, with no id in its path. */
function isNavPage(view: ViewEntry): boolean {
  return /^\/app(\/[^/[]+)?$/.test(view.path);
}

/** Every way the nav and the view map disagree, in words; empty when they agree. */
function drift(nav: readonly TenantNavItem[], views: readonly ViewEntry[]): string[] {
  const problems: string[] = [];
  for (const item of nav) {
    const view = views.find((each) => each.path === item.href);
    if (view === undefined) {
      problems.push(`${item.href} is in the nav but not in the view map`);
      continue;
    }
    if (view.name !== item.label) problems.push(`${item.href} is "${item.label}" in the nav but "${view.name}" in the view map`);
    const needs = item.needs ?? null;
    if (view.permission !== needs) {
      problems.push(`${item.href} needs ${String(needs)} in the nav but ${String(view.permission)} in the view map`);
    }
  }
  for (const view of views.filter(isNavPage)) {
    if (!nav.some((item) => item.href === view.path)) problems.push(`${view.path} is in the view map but not in the nav`);
  }
  return problems;
}

function navWith(href: string, change: (item: TenantNavItem) => TenantNavItem | null): TenantNavItem[] {
  return TENANT_NAV.flatMap((item) => {
    if (item.href !== href) return [item];
    const changed = change(item);
    return changed === null ? [] : [changed];
  });
}

describe('the view map against the tenant nav', () => {
  it('finds a nav permission the view map does not have', () => {
    const nav = navWith('/app/payments', (item) => ({ ...item, needs: 'members.read' }));
    expect(drift(nav, VIEW_MAP)).toEqual(['/app/payments needs members.read in the nav but payments.read in the view map']);
  });

  it('finds a nav item that every role sees while the view map gates it', () => {
    const nav = navWith('/app/settings', ({ href, label }) => ({ href, label }));
    expect(drift(nav, VIEW_MAP)).toEqual(['/app/settings needs null in the nav but settings.read in the view map']);
  });

  it('finds a nav label that is not the view name', () => {
    const nav = navWith('/app/access', (item) => ({ ...item, label: 'Doors' }));
    expect(drift(nav, VIEW_MAP)).toEqual(['/app/access is "Doors" in the nav but "Access" in the view map']);
  });

  it('finds a nav page the view map lacks, and a view map page the nav lacks', () => {
    const nav = [...navWith('/app/reports', () => null), { href: '/app/invoices', label: 'Invoices' }];
    expect(drift(nav, VIEW_MAP)).toEqual([
      '/app/invoices is in the nav but not in the view map',
      '/app/reports is in the view map but not in the nav',
    ]);
  });

  it('agrees on every page the nav shows', () => {
    expect(TENANT_NAV.length).toBeGreaterThan(0);
    expect(drift(TENANT_NAV, VIEW_MAP)).toEqual([]);
  });

  it('names its areas as the nav labels its pages, in the nav order', () => {
    expect(TENANT_NAV.map((item) => item.label)).toEqual([...INTENT_AREAS]);
  });
});
