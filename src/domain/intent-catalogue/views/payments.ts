import type { ViewEntry } from '../entry';

export const PAYMENTS_VIEW = {
  id: 'payments',
  name: 'Payments',
  description:
    'Payment runs and dunning: each run’s charges, failed payments and who is in open dunning.',
  path: '/app/payments',
  area: 'Payments',
  permission: 'payments.read',
} as const satisfies ViewEntry;
