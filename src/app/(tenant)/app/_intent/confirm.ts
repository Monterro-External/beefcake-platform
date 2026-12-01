/**
 * The client half of the intent registry: which server action Confirm calls
 * for each intent, and how the arguments its preview prepared (`previews.ts`)
 * map onto the action's parameters.
 *
 * The actions are the pages' own, unchanged. Each checks permission and the
 * rules again, and its result is what the intent card shows.
 */

import { setNumericSetting } from '@/app/actions/settings';
import { type ActionResult, freezeSubscription } from '@/app/actions/subscriptions';
import type { ConfirmArguments, IntentId } from '@/domain/intents';

export type ConfirmFunction = (args: ConfirmArguments) => Promise<ActionResult>;

export const INTENT_CONFIRMS: Readonly<Record<IntentId, ConfirmFunction>> = {
  'freeze-subscription': (args) =>
    freezeSubscription(String(args.subscriptionId), String(args.startsOn), Number(args.months), String(args.reason)),
  'change-setting': (args) => setNumericSetting(String(args.key), String(args.value)),
};
