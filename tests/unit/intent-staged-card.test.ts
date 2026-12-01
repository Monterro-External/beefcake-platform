import { describe, expect, it } from 'vitest';
import { predictedIntent } from '@/app/(tenant)/app/_intent/completion';

// The intent card builds up in stages, the area first. While the intent
// engine has not answered, the waiting card shows the area of the intent the
// completion predicts from the typed text, with skeleton rows below it.

const INTENTS = [
  { name: 'Freeze a subscription', area: 'Members' },
  { name: 'Find a member', area: 'Members' },
  { name: 'Change a setting', area: 'Settings' },
] as const;

describe('the intent the completion predicts', () => {
  it('is the first intent whose name the typed text starts, ignoring case', () => {
    expect(predictedIntent('freeze a sub', INTENTS)).toEqual({ name: 'Freeze a subscription', area: 'Members' });
    expect(predictedIntent('CHANGE', INTENTS)).toEqual({ name: 'Change a setting', area: 'Settings' });
  });

  it('is the intent typed in full', () => {
    expect(predictedIntent('change a setting', INTENTS)?.area).toBe('Settings');
  });

  it('is none when the text starts no intent name', () => {
    expect(predictedIntent('freeze sara lind', INTENTS)).toBeNull();
    expect(predictedIntent('', INTENTS)).toBeNull();
  });
});
