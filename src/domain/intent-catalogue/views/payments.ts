import type { ViewEntry } from '../entry';

export const PAYMENTS_VIEW = {
  id: 'payments',
  name: 'Payments',
  description:
    'Payment runs and dunning: each run’s charges, failed payments and who is in open dunning. Each run opens its own page. Staff may write: sv "betalningskörningarna"; no "trekkjøringene"; fi "veloitusajot"; da "betalingskørslerne"; en "payment runs".',
  path: '/app/payments',
  area: 'Payments',
  permission: 'payments.read',
} as const satisfies ViewEntry;
