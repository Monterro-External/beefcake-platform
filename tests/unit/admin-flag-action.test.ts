/**
 * The admin flag action returns its ActionResult for input a user can send,
 * rather than throwing out of the server action (CODING_STANDARDS.md, Server
 * actions). The session and Next's cache are stubbed: every case here returns
 * before the action touches the database or the clock.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ isBeefcakeStaff: true }));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/session', () => ({
  getSession: async () => ({
    user: { id: 'usr_staff', email: 'staff@beefcake.example', role: session.isBeefcakeStaff ? 'beefcake_admin' : 'owner' },
    isBeefcakeStaff: session.isBeefcakeStaff,
  }),
}));

const { setTenantFlag } = await import('@/app/actions/admin');

beforeEach(() => {
  session.isBeefcakeStaff = true;
});

describe('setting a tenant flag from admin', () => {
  it('rejects an empty tenant id with a result instead of throwing', async () => {
    await expect(setTenantFlag('', 'member_app', true)).resolves.toEqual({ ok: false, message: 'No such tenant.' });
  });

  it('rejects anyone who is not Beefcake staff', async () => {
    session.isBeefcakeStaff = false;
    const result = await setTenantFlag('ten_a', 'member_app', true);
    expect(result.ok).toBe(false);
  });

  it('rejects an unknown flag', async () => {
    await expect(setTenantFlag('ten_a', 'no_such_flag', true)).resolves.toEqual({
      ok: false,
      message: 'Unknown flag: no_such_flag',
    });
  });
});
