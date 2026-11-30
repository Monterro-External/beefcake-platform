/**
 * A member is `active` or `blocked`. Blocking stops the access card whatever the
 * subscription says; unblocking gives it back. Neither is the member joining.
 */

export type MemberStatus = 'active' | 'blocked';

export type MemberStatusChange = 'blocked' | 'unblocked';

/**
 * What a change of member status amounts to, or `null` when nothing changed.
 * Setting an active member to active is not an event.
 */
export function memberStatusChange(
  previous: string,
  next: MemberStatus,
): MemberStatusChange | null {
  if (previous === next) return null;
  return next === 'blocked' ? 'blocked' : 'unblocked';
}
