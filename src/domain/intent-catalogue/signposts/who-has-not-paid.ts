import type { SignpostEntry } from '../entry';

/** Points to the Overview, where every staff role sees the dunning card. */
export const WHO_HAS_NOT_PAID = {
  id: 'who-has-not-paid',
  name: 'Who has not paid',
  description:
    'Staff want to know which members have not paid: failed or missed payments, overdue debts and members in dunning.',
  view: 'overview',
} as const satisfies SignpostEntry;
