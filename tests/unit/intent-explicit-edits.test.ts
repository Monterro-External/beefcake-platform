import { describe, expect, it } from 'vitest';
import type { PlainDate } from '@/domain/dates';
import {
  type DecisionAnswers,
  type FieldContext,
  INTENTS,
  buildFields,
  fieldQuestion,
  filledValues,
  mentionedQuestion,
} from '@/domain/intents';

// A value staff typed in a field is what the field holds, even when the field
// does not take it: Confirm never falls back to what the intent engine read
// while the control shows something else.

const FREEZE = INTENTS.find((intent) => intent.id === 'freeze-subscription');
const REGISTER = INTENTS.find((intent) => intent.id === 'register-member');
if (FREEZE === undefined || REGISTER === undefined) throw new Error('Both intents are described');

const today = '2026-12-01' as PlainDate;
const sara = { memberId: 'mem_sara', name: 'Sara Lind', siteName: 'Solna', joinedYear: 2024 };

const freezeAnswers: DecisionAnswers = {
  [fieldQuestion(FREEZE.id, 'member')]: { type: 'choice', probabilities: { 'Sara Lind, Solna, joined 2024': 1 } },
  [mentionedQuestion(FREEZE.id, 'member')]: { type: 'yes_no', probability: 0.95 },
  [fieldQuestion(FREEZE.id, 'months')]: { type: 'choice', probabilities: { '2 months': 0.96 } },
  [mentionedQuestion(FREEZE.id, 'months')]: { type: 'yes_no', probability: 0.95 },
  [fieldQuestion(FREEZE.id, 'reason')]: { type: 'choice', probabilities: { Injury: 0.95 } },
  [mentionedQuestion(FREEZE.id, 'reason')]: { type: 'yes_no', probability: 0.95 },
};

const context = (pinned: Record<string, string>): FieldContext => ({
  today,
  text: 'freeze sara lind 2 months injury',
  candidates: [sara],
  tooManyMembers: null,
  pinned,
  pinnedMembers: [],
});

const freezeFields = (pinned: Record<string, string>) => buildFields(FREEZE, freezeAnswers, context(pinned));
const months = (pinned: Record<string, string>) => freezeFields(pinned).find((field) => field.id === 'months');

describe('a value staff typed in a field', () => {
  it('is what Confirm uses when the field takes it', () => {
    expect(filledValues(freezeFields({ months: '3' }))).toMatchObject({ months: '3' });
  });

  it('is never replaced by the value the intent engine read when the field does not take it', () => {
    expect(months({ months: '13' })).toMatchObject({ state: 'skeleton', value: null });
    expect(filledValues(freezeFields({ months: '13' }))).toBeNull();
  });

  it('leaves a required field empty, and Confirm waiting, when staff empty it', () => {
    expect(months({ months: '' })).toMatchObject({ state: 'skeleton', value: null });
    expect(filledValues(freezeFields({ months: '' }))).toBeNull();
    expect(filledValues(freezeFields({ startsOn: '' }))).toBeNull();
  });

  it('keeps Confirm waiting when an optional field holds a value it does not take', () => {
    const choices = {
      sites: [{ value: 'sit_solna', label: 'Solna', criteria: 'Solna' }],
      plans: [{ value: 'pln_gold', label: 'Gold', criteria: 'Gold' }],
    };
    const registering = (pinned: Record<string, string>) =>
      buildFields(REGISTER, {}, {
        ...context({ name: 'Erik Holm', email: 'erik@example.se', site: 'sit_solna', plan: 'pln_gold', ...pinned }),
        text: '',
        choices,
      });
    expect(filledValues(registering({}))).not.toBeNull();
    expect(registering({ birthYear: '1800' }).find((field) => field.id === 'birthYear')).toMatchObject({
      state: 'skeleton',
      value: null,
    });
    expect(filledValues(registering({ birthYear: '1800' }))).toBeNull();
  });

  it('hands a member back to the intent engine when staff let go of the one they chose', () => {
    const member = freezeFields({ member: '' }).find((field) => field.id === 'member');
    expect(member).toMatchObject({ state: 'filled', value: 'mem_sara', pinned: false });
  });
});
