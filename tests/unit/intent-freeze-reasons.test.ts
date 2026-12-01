import { describe, expect, it } from 'vitest';
import { FREEZE_REASONS } from '@/domain/freezes';
import { INTENTS } from '@/domain/intents';

// One list of freeze reasons: the member page's freeze form and the intent
// card offer the same values with the same labels.

describe('the reasons a freeze is saved with', () => {
  it('are travel, injury, parental leave, work and other, each with a label', () => {
    expect(FREEZE_REASONS.map(({ value, label }) => [value, label])).toEqual([
      ['travel', 'Travel'],
      ['injury', 'Injury'],
      ['parental_leave', 'Parental leave'],
      ['work', 'Work'],
      ['other', 'Other'],
    ]);
  });

  it('are the reasons the freeze intent card offers', () => {
    const reason = INTENTS.find((intent) => intent.id === 'freeze-subscription')?.fields.find(
      (field) => field.id === 'reason',
    );
    expect(reason !== undefined && 'options' in reason ? reason.options : null).toBe(FREEZE_REASONS);
  });
});
