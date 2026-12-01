import { describe, expect, it } from 'vitest';
import { fieldsCorrectedByHand } from '@/domain/intent-usage';

// AC17: "number of fields corrected by hand" in intent.confirmed. Accepting a
// suggestion or choosing a chip pins the value too, but takes what the intent
// engine offered: only a value staff typed or chose in the control themselves
// is a correction.

describe('fields corrected by hand', () => {
  it('counts a value staff typed or chose in the field themselves', () => {
    expect(
      fieldsCorrectedByHand({
        months: { value: '3', by: 'hand' },
        reason: { value: 'injury', by: 'hand' },
      }),
    ).toBe(2);
  });

  it('does not count an accepted suggestion or a chosen chip', () => {
    expect(
      fieldsCorrectedByHand({
        member: { value: 'mem_1', by: 'chip' },
        reason: { value: 'injury', by: 'accepted' },
        months: { value: '2', by: 'hand' },
      }),
    ).toBe(1);
  });

  it('does not count a field handed back to the intent engine', () => {
    expect(fieldsCorrectedByHand({ member: { value: '', by: 'hand' } })).toBe(0);
  });

  it('is nothing when staff set nothing', () => {
    expect(fieldsCorrectedByHand({})).toBe(0);
  });
});
