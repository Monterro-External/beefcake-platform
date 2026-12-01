/**
 * Blocking stops a member's access card whatever the subscription says;
 * unblocking gives it back. Neither is the member joining.
 */

import type { MemberStatus } from './access-rules';

export type MemberStatusChange = 'blocked' | 'unblocked';

/**
 * What moving a member from `previous` to `next` amounts to.
 *
 * `null` when it is neither a block nor an unblock: the status did not change,
 * or a former member, who has no block to lift, was set active.
 */
export function memberStatusChange(
  previous: MemberStatus,
  next: 'active' | 'blocked',
): MemberStatusChange | null {
  if (previous === next) return null;
  if (next === 'blocked') return 'blocked';
  return previous === 'blocked' ? 'unblocked' : null;
}
