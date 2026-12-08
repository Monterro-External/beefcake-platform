import { type IntentDescription, INTENT_ROLES } from '../entry';

/**
 * Find a member has no field: what it searches for is the part of the typed
 * text that points at members (`MemberLookup.search`), and its answer is the
 * Members list's own search.
 */
export const FIND_MEMBER = {
  id: 'find-member',
  name: 'Find a member',
  description:
    'Staff want to find or look up a member, or typed only a person’s name, an email, a phone number or a card id. The answer is the Members list, searched for those words. Staff may write: sv "hitta", "sök", "leta upp", "telefonnummer"; no "finn", "søk", "slå opp", "telefonnummer"; fi "etsi", "hae", "puhelinnumero"; da "find", "søg", "slå", "telefonnummer"; en "find", "look up", "phone number".',
  view: 'members',
  area: 'Members',
  kind: 'know',
  roles: INTENT_ROLES,
  fields: [],
} as const satisfies IntentDescription;
