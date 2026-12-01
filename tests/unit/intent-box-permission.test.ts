import { describe, expect, it } from 'vitest';
import type { User } from '@/db/schema';
import { type Session, can } from '@/lib/session';

function sessionAs(role: User['role'], isBeefcakeStaff = false): Session {
  return {
    user: { role } as User,
    tenant: null,
    site: null,
    member: null,
    impersonating: null,
    isBeefcakeStaff,
  };
}

describe('using the intent box as a permission', () => {
  it('lets every tenant staff role use the intent box', () => {
    for (const role of ['owner', 'site_manager', 'front_desk'] as const) {
      expect(can(sessionAs(role), 'intent_box.use')).toBe(true);
    }
  });

  it('keeps members and impersonating Beefcake staff out of the intent box', () => {
    expect(can(sessionAs('member'), 'intent_box.use')).toBe(false);
    expect(can(sessionAs('beefcake_admin', true), 'intent_box.use')).toBe(false);
  });
});
