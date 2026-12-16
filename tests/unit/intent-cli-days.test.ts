/**
 * The day the intent CLIs file their work under: a measurement's result file
 * (`npm run intent:measure`) and the weekly reading's drafts file
 * (`npm run intent:reading -- drafts`). An instant becomes a calendar day in
 * Stockholm through `localDay()`, never by slicing the UTC string, so a run
 * just before midnight UTC in winter is already the next day.
 */

import { describe, expect, it } from 'vitest';
import { measurementDay } from '@/intent-measure/cli';
import { readingWeek } from '@/domain/intent-reading';
import { DRAFTS_DIR, draftsFile, readingNow } from '@/intent-reading/cli';

describe('the day a measurement is filed under', () => {
  it('is the next day at 23:30 UTC in winter, when Stockholm is past midnight', () => {
    expect(measurementDay(new Date('2026-11-30T23:30:00.000Z'))).toBe('2026-12-01');
  });

  it('is the same day at 22:30 UTC in winter', () => {
    expect(measurementDay(new Date('2026-11-30T22:30:00.000Z'))).toBe('2026-11-30');
  });

  it('turns the month at 22:30 UTC in summer, when Stockholm is two hours ahead', () => {
    expect(measurementDay(new Date('2026-06-30T22:30:00.000Z'))).toBe('2026-07-01');
  });

  it('reaches the leap day at 23:30 UTC on 28 February of a leap year', () => {
    expect(measurementDay(new Date('2028-02-28T23:30:00.000Z'))).toBe('2028-02-29');
  });
});

describe('the drafts file of the weekly reading', () => {
  it('is named by the Stockholm day, the next one at 23:30 UTC in winter', () => {
    expect(draftsFile(new Date('2026-11-30T23:30:00.000Z'))).toBe(`${DRAFTS_DIR}/2026-12-01.json`);
  });

  it('is named by the same day earlier that evening', () => {
    expect(draftsFile(new Date('2026-11-30T12:00:00.000Z'))).toBe(`${DRAFTS_DIR}/2026-11-30.json`);
  });
});

describe('the weekly reading run as if it were another day', () => {
  const clock = (): Date => new Date('2026-12-15T15:00:00.000Z');

  it('reads the real clock without --now', () => {
    expect(readingNow(['queue'], clock)).toEqual(clock());
  });

  it('takes the week before a day given with --now, so a demo on a Tuesday can read that same week', () => {
    const now = readingNow(['queue', '--now', '2026-12-21'], clock);
    // Midnight in Stockholm, where the reading's weeks run.
    expect(now).toEqual(new Date('2026-12-20T23:00:00.000Z'));
    expect(readingWeek(now as Date)).toMatchObject({ firstDay: '2026-12-14', lastDay: '2026-12-20' });
  });

  it('takes an instant, and refuses anything that is neither', () => {
    expect(readingNow(['note', '--now', '2026-12-21T09:00:00Z'], clock)).toEqual(new Date('2026-12-21T09:00:00.000Z'));
    expect(readingNow(['note', '--now', 'monday'], clock)).toEqual({ error: '--now takes a day (2026-12-21) or an instant with its zone (2026-12-21T09:00:00Z), not "monday".' });
    expect(readingNow(['note', '--now'], clock)).toHaveProperty('error');
  });

  it('refuses an instant without its zone, which would read another week on a host in another zone', () => {
    expect(readingNow(['note', '--now', '2026-12-20T23:30:00'], clock)).toHaveProperty('error');
    expect(readingNow(['note', '--now', '2026-12-21T00:30:00+01:00'], clock)).toEqual(new Date('2026-12-20T23:30:00.000Z'));
  });
});
