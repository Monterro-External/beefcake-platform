import { type IntentDescription, INTENT_ROLES } from '../entry';

export const SHOW_SUBSCRIPTION = {
  id: 'show-subscription',
  name: "Show a member's subscription",
  // Not this task: Danish "vis mettes medlemskab" picked cancelling, now the
  // signpost Give notice (measured 1 December). `npm run intent:measure` measures it again.
  description:
    'Staff want to see, show or look at a member’s subscription: its plan, price, binding period, access card and status. Showing or looking at a subscription is this task, not cancelling it. Staff may write: sv "visa", "medlemskap", "abonnemang", "bindningstid"; no "vis", "medlemskapet", "abonnementet", "bindingstid"; fi "näytä", "jäsenyys", "sopimus", "sitoutumisaika"; da "vis", "medlemskab", "abonnement", "bindingsperiode"; en "show", "subscription", "plan", "binding". Not this task: Give notice on a subscription.',
  view: 'member',
  area: 'Members',
  kind: 'know',
  roles: INTENT_ROLES,
  fields: [
    {
      id: 'member',
      label: 'Member',
      kind: 'member',
      required: true,
      mentioned: 'Does the text name the member whose subscription is to be shown?',
    },
  ],
} as const satisfies IntentDescription;
