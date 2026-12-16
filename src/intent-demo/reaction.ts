/**
 * What simulated staff do with an intent box answer, for the demo traffic
 * (`npm run intent:traffic`): the verdict, and the usage event the box would
 * send for it. Pure, so the rules are tested apart from the script that sends.
 */

import { INTENT_CATALOGUE, listViewOf, viewById } from '@/domain/intent-catalogue';

export type Wanted = { readonly intent: string } | { readonly view: string } | { readonly nothing: true };

export interface StaffPhrase {
  readonly role: 'front_desk' | 'owner';
  /** `{member}` is a member of the tenant, `{other}` another. */
  readonly text: string;
  readonly wanted: Wanted;
}

/** The last answer of an ask, as the ask route sends it. */
export interface Answer {
  readonly available: boolean;
  readonly traceId?: string;
  readonly cards?: readonly { readonly intentId: string }[];
  readonly view?: { readonly viewId: string };
  readonly onTopic?: boolean;
}

export type Verdict =
  | 'confirmed'
  | 'reported'
  | 'dismissed'
  | 'missed'
  | 'view followed'
  | 'other view shown'
  | 'nothing, as wanted'
  | 'nothing, off topic'
  | 'unanswered';

export interface Reaction {
  readonly verdict: Verdict;
  /** The body for `/app/intent/usage`, when staff did something the box reports. */
  readonly event?: Record<string, unknown>;
}

/** The view a link can open for the wanted view: itself, or the list a view with an id sits under (`listViewOf()`). */
function linkFor(viewId: string): string {
  const view = viewById(viewId);
  return (view === undefined ? undefined : listViewOf(view))?.id ?? viewId;
}

/** The view staff open by hand when the box did not take them there: the view itself, or the intent's own page. */
function viewWanted(wanted: Wanted): string | null {
  if ('view' in wanted) return wanted.view;
  if ('intent' in wanted) {
    const entry = INTENT_CATALOGUE.find((each) => each.id === wanted.intent);
    return entry !== undefined && 'view' in entry ? entry.view : null;
  }
  return null;
}

/**
 * A right first card is confirmed, every third after a field corrected by
 * hand. A card nobody wanted gets Wrong?, or is closed when staff wanted only a
 * page. Without a card, the browser's own rule (`missedAsk()`) decides: an
 * answer with a view link, or one judged off topic, is never a missed ask.
 */
export function reaction(phrase: StaffPhrase, answer: Answer, index: number): Reaction {
  if (!answer.available || answer.traceId === undefined) return { verdict: 'unanswered' };
  const traceId = answer.traceId;
  const first = answer.cards?.[0]?.intentId;
  if (first !== undefined) {
    if ('intent' in phrase.wanted && first === phrase.wanted.intent) {
      const fieldsCorrected = index % 3 === 0 ? 1 : 0;
      return {
        verdict: 'confirmed',
        event: { event: 'confirmed', intentId: first, msToConfirm: 3000 + 700 * (index % 7), pauses: index % 2, fieldsCorrected, traceId },
      };
    }
    if ('view' in phrase.wanted && index % 2 === 0) {
      return { verdict: 'dismissed', event: { event: 'dismissed', intentId: first, msShown: 2500, traceId } };
    }
    return { verdict: 'reported', event: { event: 'dismissed', intentId: first, msShown: 1800, reported: true, traceId } };
  }
  if (answer.view !== undefined) {
    const followed = 'view' in phrase.wanted && answer.view.viewId === linkFor(phrase.wanted.view);
    return { verdict: followed ? 'view followed' : 'other view shown' };
  }
  const opened = viewWanted(phrase.wanted);
  if (opened === null) return { verdict: 'nothing, as wanted' };
  if (answer.onTopic !== true) return { verdict: 'nothing, off topic' };
  return { verdict: 'missed', event: { event: 'missed', viewId: opened, traceId } };
}
