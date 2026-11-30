import { describe, expect, it } from 'vitest';
import { memberStatusChange } from '@/domain/members';

describe('member status changes', () => {
  it('blocking an active member is a block', () => {
    expect(memberStatusChange('active', 'blocked')).toBe('blocked');
  });

  it('blocking a former member is a block', () => {
    expect(memberStatusChange('former', 'blocked')).toBe('blocked');
  });

  it('unblocking a blocked member is an unblock, not a new member', () => {
    expect(memberStatusChange('blocked', 'active')).toBe('unblocked');
  });

  it('setting a member to the status they already have changes nothing', () => {
    expect(memberStatusChange('active', 'active')).toBeNull();
    expect(memberStatusChange('blocked', 'blocked')).toBeNull();
  });

  it('setting a former member active is not an unblock', () => {
    expect(memberStatusChange('former', 'active')).toBeNull();
  });
});
