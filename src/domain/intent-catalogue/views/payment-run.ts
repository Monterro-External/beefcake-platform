import type { ViewEntry } from '../entry';

export const PAYMENT_RUN_VIEW = {
  id: 'payment-run',
  name: 'Payment run',
  description:
    'One payment run: what was attempted, paid and failed, and the charges that did not go through. Staff may write: "öppna senaste dragningen", "åpne siste trekk", "avaa viimeisin veloitusajo", "åbn den seneste betalingskørsel", "open the latest payment run".',
  path: '/app/payments/[runId]',
  area: 'Payments',
  permission: 'payments.read',
} as const satisfies ViewEntry;
