import type { SignpostEntry } from '../entry';

/**
 * Give notice on a subscription. Members opens searched for the words the
 * member lookup matched, as Find a member's "Show all in Members" does, and
 * unsearched when no member is named (BCPLA-112 draws the view link).
 */
export const GIVE_NOTICE = {
  id: 'give-notice',
  name: 'Give notice on a subscription',
  description:
    'Staff want to give notice on a member’s subscription so that it ends: cancel or terminate the membership when the member moves or quits. The subscription ends after the notice period. Staff may write: sv "säg upp", "uppsägning", "flyttar"; no "si opp", "oppsigelse", "flytter"; fi "irtisano", "irtisanominen", "muuttaa"; da "opsig", "opsigelse", "flytter"; en "giving notice", "notice", "cancellation", "cancelled".',
  view: 'members',
} as const satisfies SignpostEntry;
