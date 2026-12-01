import type { ViewEntry } from '../entry';

export const PAYMENTS_VIEW = {
  id: 'payments',
  name: 'Payments',
  description:
    'Payment runs and dunning: each run’s charges, failed payments and who is in open dunning. Staff may write: "öppna betalningskörningarna", "åpne trekkjøringene", "avaa veloitusajot", "åbn betalingskørslerne", "open the payment runs", "show payments".',
  path: '/app/payments',
  area: 'Payments',
  permission: 'payments.read',
} as const satisfies ViewEntry;
