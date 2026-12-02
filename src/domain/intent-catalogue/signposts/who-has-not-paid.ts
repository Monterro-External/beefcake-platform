import type { SignpostEntry } from '../entry';

/** Points to the Overview, where every staff role sees the dunning card. */
export const WHO_HAS_NOT_PAID = {
  id: 'who-has-not-paid',
  name: 'Who has not paid',
  description:
    'Staff want to know which members have not paid: failed or missed payments, overdue debts and members in dunning. The answer is a list of members, not one member’s subscription. Staff may write: sv "inte betalat", "misslyckade dragningar", "restskuld", "obetalda"; no "ikke betalt", "mislykkede trekk", "skylder", "ubetalte"; fi "eivät ole maksaneet", "epäonnistui", "rästejä", "maksamattomat"; da "ikke betalt", "fejlede træk", "skylder", "ubetalte"; en "hasn\'t paid", "payments failed", "owes", "unpaid".',
  view: 'overview',
} as const satisfies SignpostEntry;
