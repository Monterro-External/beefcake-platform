import type { ViewEntry } from '../entry';

export const PAYMENT_RUN_VIEW = {
  id: 'payment-run',
  name: 'Payment run',
  description:
    'One payment run: what was attempted, paid and failed, and the charges that did not go through. Staff open it from Payments. Staff may write: sv "senaste dragningen", "betalningskörningen"; no "siste trekk", "trekkjøringen"; fi "viimeisin veloitusajo"; da "seneste betalingskørsel", "betalingskørslen"; en "latest payment run", "the payment run".',
  path: '/app/payments/[runId]',
  area: 'Payments',
  permission: 'payments.read',
} as const satisfies ViewEntry;
