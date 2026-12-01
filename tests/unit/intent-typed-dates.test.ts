import { describe, expect, it } from 'vitest';
import type { PlainDate } from '@/domain/dates';
import {
  type DecisionAnswers,
  INTENTS,
  buildField,
  buildQuestions,
  mentionedQuestion,
} from '@/domain/intents';
import { datesTyped } from '@/domain/typed-dates';
import { createFakeIntentEngine } from '@/integrations';

// AC6: a date is a typed detail. A date stated in the text is read as typed,
// filled only when the decision model's check reaches 0.85, otherwise at most
// a suggestion; with no date in the text the start date stays today.

const day = (value: string) => value as PlainDate;

describe('reading the dates typed in the text', () => {
  it('reads an ISO date as typed', () => {
    expect(datesTyped('freeze sara lind from 2026-12-15', day('2026-12-01'))).toEqual(['2026-12-15']);
  });

  it('reads a day and a month as the next such day from today', () => {
    expect(datesTyped('freeze sara from 15 december', day('2026-12-01'))).toEqual(['2026-12-15']);
    expect(datesTyped('freeze sara from december 15', day('2026-12-20'))).toEqual(['2027-12-15']);
    expect(datesTyped('frys sara från 15 dec', day('2026-12-01'))).toEqual(['2026-12-15']);
  });

  it('reads a day and a month with a year in the year typed', () => {
    expect(datesTyped('freeze anna from 15 december 2027', day('2026-12-01'))).toEqual(['2027-12-15']);
    expect(datesTyped('freeze anna from december 15, 2027', day('2026-12-01'))).toEqual(['2027-12-15']);
    expect(datesTyped('frys anna från 15 dec 2028 2 months', day('2026-12-01'))).toEqual(['2028-12-15']);
    expect(datesTyped('from 29 february 2027', day('2026-12-01'))).toEqual([]);
    expect(datesTyped('from 29 february 2028', day('2026-12-01'))).toEqual(['2028-02-29']);
  });

  it('reads the day a month ends, and no day a month does not have', () => {
    expect(datesTyped('from 31 january', day('2026-12-01'))).toEqual(['2027-01-31']);
    expect(datesTyped('from 30 november', day('2026-12-01'))).toEqual(['2027-11-30']);
    expect(datesTyped('from 31 november', day('2026-12-01'))).toEqual([]);
    expect(datesTyped('from 2026-11-31', day('2026-11-01'))).toEqual([]);
  });

  it('reads 29 February only in a leap year', () => {
    expect(datesTyped('from 2028-02-29', day('2027-12-01'))).toEqual(['2028-02-29']);
    expect(datesTyped('from 2027-02-29', day('2026-12-01'))).toEqual([]);
    expect(datesTyped('from 29 february', day('2027-03-01'))).toEqual(['2028-02-29']);
  });

  it('reads nothing from a number that is no date', () => {
    expect(datesTyped('freeze sara lind 2 months injury', day('2026-12-01'))).toEqual([]);
    expect(datesTyped('notice period 60 days', day('2026-12-01'))).toEqual([]);
  });
});

describe('the start date of a freeze as a typed detail', () => {
  const freeze = INTENTS.find((intent) => intent.id === 'freeze-subscription');
  const startsOn = freeze?.fields.find((field) => field.id === 'startsOn');
  if (freeze === undefined || startsOn === undefined) throw new Error('Freeze a subscription has a start date');
  const today = day('2026-12-01');
  const check = (probability: number): DecisionAnswers => ({
    [mentionedQuestion(freeze.id, 'startsOn')]: { type: 'yes_no', probability },
  });
  const field = (text: string, answers: DecisionAnswers, pinned: Record<string, string> = {}) =>
    buildField(freeze.id, startsOn, answers, {
      today,
      text,
      candidates: [],
      tooManyMembers: null,
      pinned,
      pinnedMembers: [],
    });

  it('is asked whether the text gives it, in the one decide call', () => {
    expect(buildQuestions([freeze], [])[mentionedQuestion(freeze.id, 'startsOn')]).toMatchObject({ type: 'yes_no' });
  });

  it('is filled with the typed date when the check reaches 0.85', () => {
    expect(field('freeze sara lind from 2026-12-15', check(0.9))).toMatchObject({ state: 'filled', value: '2026-12-15' });
  });

  it('is only a suggestion when the check is under 0.85', () => {
    expect(field('freeze sara lind from 2026-12-15', check(0.6))).toMatchObject({
      state: 'suggested',
      value: null,
      candidates: [{ value: '2026-12-15' }],
    });
  });

  it('is left for staff when the check is under 0.50', () => {
    expect(field('freeze sara lind from 2026-12-15', check(0.3))).toMatchObject({ state: 'skeleton', value: null });
  });

  it('is never a date the model gave that the text does not hold: no date typed keeps today', () => {
    expect(field('freeze sara lind 2 months injury', check(0.95))).toMatchObject({ state: 'filled', value: '2026-12-01' });
  });

  it('offers each date as a chip when the text holds more than one', () => {
    expect(field('from 2026-12-15 or 2027-01-01', check(0.95))).toMatchObject({
      state: 'candidates',
      candidates: [{ value: '2026-12-15' }, { value: '2027-01-01' }],
    });
  });

  it('keeps a date set by hand', () => {
    expect(field('from 2026-12-15', check(0.95), { startsOn: '2027-02-01' })).toMatchObject({
      state: 'filled',
      value: '2027-02-01',
      pinned: true,
    });
  });
});

describe('the fake decision model and a typed date', () => {
  const freeze = INTENTS.find((intent) => intent.id === 'freeze-subscription');
  if (freeze === undefined) throw new Error('Freeze a subscription');
  const question = mentionedQuestion(freeze.id, 'startsOn');

  it('says the text gives the start date only when a date stands in it', async () => {
    const engine = createFakeIntentEngine();
    const questions = buildQuestions([freeze], []);
    const withDate = await engine.decide({ text: 'freeze sara lind from 15 december', questions });
    const without = await engine.decide({ text: 'freeze sara lind 2 months injury', questions });
    expect(withDate.ok && withDate.answers[question]).toMatchObject({ probability: 0.95 });
    expect(without.ok && without.answers[question]).toMatchObject({ probability: 0.05 });
  });
});
