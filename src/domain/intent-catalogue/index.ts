/**
 * The registry of the intent catalogue and the view map (ADR-0011). Each
 * intent, signpost and view is one file in `intents/`, `signposts/` or
 * `views/`; a new one is a new file plus its line here. A unit test checks the
 * view map against the tenant pages on disk, and every intent's and
 * signpost's view against the view map.
 *
 * Pure: no database, no clock, no vendor.
 */

import type { CatalogueEntry, IntentDescription, SignpostEntry, ViewEntry } from './entry';
import { CHANGE_SETTING } from './intents/change-setting';
import { END_FREEZE } from './intents/end-freeze';
import { FIND_MEMBER } from './intents/find-member';
import { FREEZE_SUBSCRIPTION } from './intents/freeze-subscription';
import { REGISTER_MEMBER } from './intents/register-member';
import { SHOW_SUBSCRIPTION } from './intents/show-subscription';
import { BOOK_CLASS } from './signposts/book-class';
import { GIVE_NOTICE } from './signposts/give-notice';
import { WHO_HAS_NOT_PAID } from './signposts/who-has-not-paid';
import { SOMETHING_ELSE } from './something-else';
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

/** The signposts: tasks staff ask for that the intent box builds no intent card for. */
export const SIGNPOSTS = [GIVE_NOTICE, BOOK_CLASS, WHO_HAS_NOT_PAID] as const satisfies readonly SignpostEntry[];
export type SignpostId = (typeof SIGNPOSTS)[number]['id'];

export { SOMETHING_ELSE };

/**
 * The intent catalogue: everything the decision model chooses among, in the
 * order it is offered. The intents, then the signposts, then Something else,
 * always last. When a signpost or Something else ranks first no intent card
 * opens.
 */
export const INTENT_CATALOGUE = [
  ...CATALOGUE_INTENTS,
  ...SIGNPOSTS,
  SOMETHING_ELSE,
] as const satisfies readonly CatalogueEntry[];

/** The entries that open no intent card when they rank first: the signposts and Something else. */
export const NO_CARD_ENTRIES: readonly CatalogueEntry[] = [...SIGNPOSTS, SOMETHING_ELSE];

export function signpostById(id: string): SignpostEntry | undefined {
  return SIGNPOSTS.find((signpost) => signpost.id === id);
}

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

/**
 * The view a view link opens for `view`: the view itself, or for a view that
 * needs an id (one member, one class, one payment run) the list view its path
 * sits under, which is all a link without an id can open.
 */
export function listViewOf(view: ViewEntry, views: readonly ViewEntry[] = VIEW_MAP): ViewEntry | undefined {
  const param = view.path.indexOf('/[');
  if (param === -1) return view;
  const list = view.path.slice(0, param);
  return views.find((entry) => entry.path === list);
}

/** What the catalogue and the tenant pages disagree on. All three empty is a catalogue in step. */
export interface CatalogueGaps {
  /** Tenant page routes no view names. */
  readonly pagesWithoutView: readonly string[];
  /** Ids of views whose path is no tenant page. */
  readonly viewsWithoutPage: readonly string[];
  /** Ids of intents whose view is not in the view map. */
  readonly intentsWithoutView: readonly string[];
  /** Ids of signposts whose view is not in the view map, or needs an id (one member, one class). */
  readonly signpostsWithoutListView: readonly string[];
}

/**
 * The gaps between the tenant pages (routes such as `/app/members/[memberId]`),
 * the view map, the intents and the signposts. The pages come in from the caller, so this
 * stays pure; the unit test reads them from disk.
 */
export function catalogueGaps(
  pages: readonly string[],
  views: readonly ViewEntry[] = VIEW_MAP,
  intents: readonly IntentDescription[] = CATALOGUE_INTENTS,
  signposts: readonly SignpostEntry[] = SIGNPOSTS,
): CatalogueGaps {
  const paths = new Set(views.map((view) => view.path));
  const ids = new Set(views.map((view) => view.id));
  return {
    pagesWithoutView: pages.filter((page) => !paths.has(page)),
    viewsWithoutPage: views.filter((view) => !pages.includes(view.path)).map((view) => view.id),
    intentsWithoutView: intents.filter((intent) => !ids.has(intent.view)).map((intent) => intent.id),
    // A signpost has no fields, so nothing could fill in the id of a view such as one member.
    signpostsWithoutListView: signposts
      .filter((signpost) => views.find((view) => view.id === signpost.view)?.path.includes('[') !== false)
      .map((signpost) => signpost.id),
  };
}

export * from './entry';
