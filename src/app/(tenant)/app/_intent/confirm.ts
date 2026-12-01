/**
 * The client half of the intent registry: which server action Confirm calls
 * for each intent, and how the arguments its preview prepared (`previews.ts`)
 * map onto the action's parameters.
 *
 * The actions are the pages' own, unchanged. Each checks permission and the
 * rules again, and its result is what the intent card shows.
 */

import { setNumericSetting } from '@/app/actions/settings';
import { type ActionResult, cancelFreeze, createMember, freezeSubscription } from '@/app/actions/subscriptions';
import type { ConfirmArguments, ConfirmedIntentId } from '@/domain/intents';

/** What the action answered, and where what it made can be opened, when it made something. */
export interface ConfirmResult extends ActionResult {
  readonly link?: { readonly href: string; readonly label: string };
}

export type ConfirmFunction = (args: ConfirmArguments) => Promise<ConfirmResult>;

/** One entry per do and change intent. A know intent has no Confirm, so none here. */
export const INTENT_CONFIRMS: Readonly<Record<ConfirmedIntentId, ConfirmFunction>> = {
  'freeze-subscription': (args) =>
    freezeSubscription(String(args.subscriptionId), String(args.startsOn), Number(args.months), String(args.reason)),
  'change-setting': (args) => setNumericSetting(String(args.key), String(args.value)),
  'register-member': async (args) => {
    const result = await createMember({
      name: String(args.name),
      email: String(args.email),
      phone: String(args.phone),
      birthYear: Number(args.birthYear),
      siteId: String(args.siteId),
      planId: String(args.planId),
      issueCard: args.issueCard === true,
    });
    if (result.memberId === undefined) return result;
    return { ...result, link: { href: `/app/members/${result.memberId}`, label: 'Open member' } };
  },
  'end-freeze': (args) => cancelFreeze(String(args.freezeId)),
};
