import { type IntentDescription, INTENT_ROLES } from '../entry';

/**
 * End a freeze has one field: the member. The freeze it ends follows from the
 * member's freezes, the current one, else the next upcoming one
 * (`freezeToEnd()`), and the card's consequence names it.
 */
export const END_FREEZE = {
  id: 'end-freeze',
  name: 'End a freeze',
  description:
    'Staff want to end a member’s freeze early, or remove one that is booked, so the subscription runs again. The member is back before the freeze is over. Staff may write: sv "avsluta frys", "ta bort uppehållet", "börja träna igen", "unfreeze"; no "avslutt frys", "fjern pausen", "begynne å trene igjen", "unfreeze"; fi "lopeta", "poista tauko", "aloittaa", "unfreeze"; da "afslut frys", "fjern pausen", "træne igen", "unfreeze"; en "end", "remove his freeze", "start again", "reactivate".',
  view: 'member',
  area: 'Members',
  kind: 'do',
  roles: INTENT_ROLES,
  fields: [
    {
      id: 'member',
      label: 'Member',
      kind: 'member',
      required: true,
      mentioned: 'Does the text name the member whose freeze is to end?',
    },
  ],
} as const satisfies IntentDescription;
