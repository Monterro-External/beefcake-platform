/**
 * Switching the intent box on, below the server actions and the ask route:
 * the owner's opt-in with its acceptance event, and the first-use notice that
 * holds an ask back until the staff user has acknowledged it.
 *
 * The seam the unit tests use, as `askIntents()` is for the ask. Who is acting
 * comes from the scope, which the session builds from the user record.
 */

import type { ActionResult } from '@/app/actions/subscriptions';
import { recordEvent } from '@/db/repositories/observability';
import type { TenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import * as usersRepo from '@/db/repositories/users';
import { INTENT_BOX_SWITCH_REFUSALS, decideIntentBoxSwitch, hasAcknowledgedIntentNotice } from '@/domain/intent-opt-in';
import { flagKey } from '@/domain/tenant-settings';
import type { Integrations } from '@/integrations';
import { type AskInput, type AskOutcome, askIntents } from './ask';

export interface IntentBoxSwitchInput {
  /** The tenant's segment: key accounts are not offered the switch. */
  readonly segment: string;
  readonly enabled: boolean;
  /** The names of the sub-processors the owner accepted on screen. */
  readonly accepted: readonly string[];
  readonly at: string;
}

/**
 * Turn the tenant's intent box on or off as the scope's actor. Turning it on
 * records the owner's acceptance of the sub-processors as its own event, next
 * to the flag change every flag records.
 */
export function switchIntentBox(scope: TenantScope, input: IntentBoxSwitchInput): ActionResult {
  const decision = decideIntentBoxSwitch({
    role: scope.actorRole,
    segment: input.segment,
    enabled: input.enabled,
    accepted: input.accepted,
  });
  if (!decision.ok) return { ok: false, message: INTENT_BOX_SWITCH_REFUSALS[decision.reason] };

  tenantsRepo.setSetting(scope, flagKey('intent_box'), String(input.enabled), input.at);
  if (decision.acceptance !== null) {
    recordEvent(scope, {
      action: 'intent_box.accepted',
      subjectType: 'flag',
      subjectId: 'intent_box',
      payload: { sub_processors: decision.acceptance.map(({ name, country }) => ({ name, country })) },
      at: input.at,
    });
  }
  recordEvent(scope, {
    action: 'settings.changed',
    subjectType: 'flag',
    subjectId: 'intent_box',
    payload: { flag: 'intent_box', enabled: input.enabled },
    at: input.at,
  });
  return { ok: true, message: input.enabled ? 'The intent box is on.' : 'The intent box is off.' };
}

/** The staff user has not acknowledged the first-use notice: nothing was looked up or sent. */
export interface NoticeUnacknowledged {
  readonly notice: 'unacknowledged';
}

/**
 * One ask, for the scope's staff user, held back until they have acknowledged
 * the first-use notice. Before that the intent engine is not called at all.
 */
export async function askAfterNotice(
  scope: TenantScope,
  input: AskInput,
  integrations: Pick<Integrations, 'intent'>,
): Promise<AskOutcome | NoticeUnacknowledged> {
  if (!hasAcknowledgedIntentNotice(usersRepo.intentNoticeAcknowledgedAt(scope))) return { notice: 'unacknowledged' };
  return askIntents(scope, input, integrations);
}
