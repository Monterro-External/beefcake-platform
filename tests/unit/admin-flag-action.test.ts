/**
 * The admin flag action returns its ActionResult for input a user can send,
 * rather than throwing out of the server action (CODING_STANDARDS.md, Server
 * actions). The session, Next's cache and the tenants repository are stubbed,
 * so no case depends on whether a local database exists, and each asserts the
 * exact message: every rejection is { ok: false }, so ok alone does not say
 * which branch ran.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ isBeefcakeStaff: true }));
const tenantsRepo = vi.hoisted(() => ({ getTenant: vi.fn(() => null), setSetting: vi.fn() }));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/db/repositories/tenants', () => tenantsRepo);
vi.mock('@/lib/session', () => ({
  getSession: async () => ({
    user: { id: 'usr_staff', email: 'staff@beefcake.example', role: session.isBeefcakeStaff ? 'beefcake_admin' : 'owner' },
    isBeefcakeStaff: session.isBeefcakeStaff,
  }),
}));

const { setTenantFlag } = await import('@/app/actions/admin');

beforeEach(() => {
  session.isBeefcakeStaff = true;
  tenantsRepo.getTenant.mockClear();
});

describe('setting a tenant flag from admin', () => {
  it('rejects an empty tenant id with a result instead of throwing', async () => {
    await expect(setTenantFlag('', 'member_app', true)).resolves.toEqual({ ok: false, message: 'No such tenant.' });
  });

  it('rejects anyone who is not Beefcake staff', async () => {
    session.isBeefcakeStaff = false;
    const result = await setTenantFlag('ten_a', 'member_app', true);
    expect(result).toEqual({ ok: false, message: 'Only Beefcake staff can change a tenant flag from admin.' });
    expect(tenantsRepo.getTenant).not.toHaveBeenCalled();
  });

  it('rejects an unknown flag', async () => {
    await expect(setTenantFlag('ten_a', 'no_such_flag', true)).resolves.toEqual({
      ok: false,
      message: 'Unknown flag: no_such_flag',
    });
  });
});
