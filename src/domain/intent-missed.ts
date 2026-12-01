/**
 * Missed asks (BCPLA-117, docs/domain-glossary.md "Intent box"): an on-topic
 * ask that opened no intent card and no view link, followed by the same staff
 * user opening a tenant page by hand within 10 seconds. The box failed on it
 * silently, so it is marked on the ask's trace with the view staff went to:
 * the first candidates for new signposts and intents (BCPLA-107's queue and
 * weekly note read it). No event is recorded, and no path beyond the view id
 * leaves the browser.
 *
 * Pure: the instants come in from the caller, in milliseconds on one clock.
 */

import { VIEW_MAP, type ViewEntry } from './intent-catalogue';
import { type TraceScore, traceScore } from './intent-log';
import { MISSED_SCORE } from './intent-reading';
import type { AskAnswer } from './intents';

/** A page opened this long after the answer, or sooner, counts. */
export const MISSED_ASK_WINDOW_MS = 10_000;

/** The last answer the intent box showed, when it came in and for whom. */
export interface AnsweredAsk {
  readonly at: number;
  readonly userId: string;
  readonly answer: AskAnswer;
}

/** A tenant page opened by hand: its path, when and by whom. */
export interface PageOpened {
  readonly at: number;
  readonly userId: string;
  readonly path: string;
}

/**
 * The view a path of the tenant surface opens, by the view map, or undefined.
 * A bracketed segment such as `[memberId]` matches any one segment; a literal
 * segment wins over it (`/app/members/new` is New member, not one member).
 */
export function viewForPath(path: string, views: readonly ViewEntry[] = VIEW_MAP): ViewEntry | undefined {
  const segments = segmentsOf(path);
  const matches = views.filter((view) => {
    const pattern = segmentsOf(view.path);
    return (
      pattern.length === segments.length &&
      pattern.every((part, index) => part === segments[index] || (part.startsWith('[') && part.endsWith(']')))
    );
  });
  // Fewest parameters first: the literal page before the one with an id.
  return matches.sort((a, b) => parameters(a.path) - parameters(b.path))[0];
}

/**
 * The id of the view a missed ask went to, or null when this is no missed ask:
 * the answer showed an intent card or a view link, was off-topic or
 * unavailable, another user opened the page, it was opened before the answer
 * or more than 10 seconds after it, or the path is no tenant page.
 */
export function missedAsk(ask: AnsweredAsk, opened: PageOpened, views: readonly ViewEntry[] = VIEW_MAP): string | null {
  const { answer } = ask;
  if (!answer.available || answer.cards.length > 0 || answer.view !== undefined || answer.onTopic !== true) return null;
  if (opened.userId !== ask.userId) return null;
  const after = opened.at - ask.at;
  if (after < 0 || after > MISSED_ASK_WINDOW_MS) return null;
  return viewForPath(opened.path, views)?.id ?? null;
}

/** The score on a missed ask's trace: `missed`, valued with the view id. */
export function missedScore(traceId: string, viewId: string): TraceScore {
  return traceScore(traceId, MISSED_SCORE, viewId);
}

function segmentsOf(path: string): string[] {
  const bare = path.split(/[?#]/)[0] ?? '';
  return bare.split('/').filter((segment) => segment !== '');
}

function parameters(path: string): number {
  return segmentsOf(path).filter((segment) => segment.startsWith('[')).length;
}
