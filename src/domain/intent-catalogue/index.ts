/**
 * The registry of the intent catalogue and the view map (ADR-0011). Each
 * intent and each view is one file in `intents/` or `views/`; a new one is a
 * new file plus its line here. A unit test checks the view map against the
 * tenant pages on disk and every intent's view against the view map.
 *
 * Pure: no database, no clock, no vendor.
 */

import type { IntentDescription, ViewEntry } from './entry';
import { CHANGE_SETTING } from './intents/change-setting';
import { END_FREEZE } from './intents/end-freeze';
import { FIND_MEMBER } from './intents/find-member';
import { FREEZE_SUBSCRIPTION } from './intents/freeze-subscription';
import { REGISTER_MEMBER } from './intents/register-member';
import { SHOW_SUBSCRIPTION } from './intents/show-subscription';
import { ACCESS_VIEW } from './views/access';
import { CLASS_VIEW } from './views/class';
import { CLASSES_VIEW } from './views/classes';
import { MEMBER_VIEW } from './views/member';
import { MEMBERS_VIEW } from './views/members';
import { NEW_MEMBER_VIEW } from './views/new-member';
import { OVERVIEW_VIEW } from './views/overview';
import { PAYMENT_RUN_VIEW } from './views/payment-run';
import { PAYMENTS_VIEW } from './views/payments';
import { REPORTS_VIEW } from './views/reports';
import { SETTINGS_VIEW } from './views/settings';

/**
 * The intents, in the order the decision model is offered them. `INTENTS` in
 * `src/domain/intents.ts` is this list; a new intent also needs its preview
 * and, unless it is a know intent, its confirm binding, which the compiler asks
 * for.
 */
export const CATALOGUE_INTENTS = [
  FREEZE_SUBSCRIPTION,
  CHANGE_SETTING,
  REGISTER_MEMBER,
  FIND_MEMBER,
  SHOW_SUBSCRIPTION,
  END_FREEZE,
] as const satisfies readonly IntentDescription[];

/** The view map: every page of the tenant surface, in the nav's order. */
export const VIEW_MAP = [
  OVERVIEW_VIEW,
  MEMBERS_VIEW,
  MEMBER_VIEW,
  NEW_MEMBER_VIEW,
  CLASSES_VIEW,
  CLASS_VIEW,
  PAYMENTS_VIEW,
  PAYMENT_RUN_VIEW,
  ACCESS_VIEW,
  REPORTS_VIEW,
  SETTINGS_VIEW,
] as const satisfies readonly ViewEntry[];
export type ViewId = (typeof VIEW_MAP)[number]['id'];

export function viewById(id: string): ViewEntry | undefined {
  return VIEW_MAP.find((view) => view.id === id);
}

/** What the catalogue and the tenant pages disagree on. All three empty is a catalogue in step. */
export interface CatalogueGaps {
  /** Tenant page routes no view names. */
  readonly pagesWithoutView: readonly string[];
  /** Ids of views whose path is no tenant page. */
  readonly viewsWithoutPage: readonly string[];
  /** Ids of intents whose view is not in the view map. */
  readonly intentsWithoutView: readonly string[];
}

/**
 * The gaps between the tenant pages (routes such as `/app/members/[memberId]`),
 * the view map and the intents. The pages come in from the caller, so this
 * stays pure; the unit test reads them from disk.
 */
export function catalogueGaps(
  pages: readonly string[],
  views: readonly ViewEntry[] = VIEW_MAP,
  intents: readonly IntentDescription[] = CATALOGUE_INTENTS,
): CatalogueGaps {
  const paths = new Set(views.map((view) => view.path));
  const ids = new Set(views.map((view) => view.id));
  return {
    pagesWithoutView: pages.filter((page) => !paths.has(page)),
    viewsWithoutPage: views.filter((view) => !pages.includes(view.path)).map((view) => view.id),
    intentsWithoutView: intents.filter((intent) => !ids.has(intent.view)).map((intent) => intent.id),
  };
}

export * from './entry';
