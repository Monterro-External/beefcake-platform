import { describe, expect, it } from 'vitest';
import { assertPlainDate } from '@/domain/dates';
import {
  type AskCount,
  type BreakerState,
  CLOSED_BREAKER,
  DAILY_ASK_CAP,
  afterDecision,
  countAsk,
  isBreakerOpen,
} from '@/domain/intent-limits';

// The breaker and the daily ask cap of the intent engine (ADR-0010, BCPLA-94).
// Pure rules: every instant and day is passed in.

const T0 = new Date('2026-08-26T08:00:00.000Z');
const later = (seconds: number): Date => new Date(T0.getTime() + seconds * 1000);

function failing(times: number, from: BreakerState = CLOSED_BREAKER, at: Date = T0): BreakerState {
  let state = from;
  for (let i = 0; i < times; i += 1) state = afterDecision(state, 'failed', at);
  return state;
}

describe('the breaker', () => {
  it('stays closed after two failures in a row', () => {
    expect(isBreakerOpen(failing(2), T0)).toBe(false);
  });

  it('opens on the third failure in a row', () => {
    expect(isBreakerOpen(failing(3), T0)).toBe(true);
  });

  it('counts failures in a row only: an answer in between starts the count again', () => {
    const state = failing(2, afterDecision(failing(2), 'answered', T0));
    expect(isBreakerOpen(state, T0)).toBe(false);
  });

  it('is still open 59 seconds after it opened', () => {
    expect(isBreakerOpen(failing(3), later(59))).toBe(true);
  });

  it('closes 60 seconds after it opened', () => {
    expect(isBreakerOpen(failing(3), later(60))).toBe(false);
  });

  it('needs three new failures in a row to open again once it has closed', () => {
    const reopened = failing(2, failing(3), later(61));
    expect(isBreakerOpen(reopened, later(61))).toBe(false);
    expect(isBreakerOpen(failing(1, reopened, later(62)), later(62))).toBe(true);
  });

  it('opens for 60 seconds from the third failure, not from the first', () => {
    const state = afterDecision(failing(2, CLOSED_BREAKER, T0), 'failed', later(30));
    expect(isBreakerOpen(state, later(89))).toBe(true);
    expect(isBreakerOpen(state, later(90))).toBe(false);
  });
});

describe('the daily ask cap', () => {
  const today = assertPlainDate('2026-08-26');
  const tomorrow = assertPlainDate('2026-08-27');

  it('is 5,000 asks a day', () => {
    expect(DAILY_ASK_CAP).toBe(5000);
  });

  it('allows the first ask of a day and counts it', () => {
    expect(countAsk(undefined, today)).toEqual({ count: { day: today, asks: 1 }, allowed: true, reached: false });
  });

  it('allows ask number 5,000', () => {
    const counted = countAsk({ day: today, asks: 4999 }, today);
    expect(counted.allowed).toBe(true);
    expect(counted.reached).toBe(false);
  });

  it('refuses ask number 5,001 and says the cap was reached just now', () => {
    const counted = countAsk({ day: today, asks: 5000 }, today);
    expect(counted.allowed).toBe(false);
    expect(counted.reached).toBe(true);
  });

  it('keeps refusing after that without reaching the cap a second time', () => {
    const counted = countAsk({ day: today, asks: 5001 }, today);
    expect(counted.allowed).toBe(false);
    expect(counted.reached).toBe(false);
  });

  it('starts from one again on the next local day', () => {
    const capped: AskCount = { day: today, asks: 7000 };
    expect(countAsk(capped, tomorrow)).toEqual({ count: { day: tomorrow, asks: 1 }, allowed: true, reached: false });
  });
});
