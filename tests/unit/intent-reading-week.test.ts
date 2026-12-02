/**
 * The week a weekly reading covers (BCPLA-107, PR #53 review): the ISO week
 * before the one the script runs in, Monday 00:00 to Monday 00:00 in
 * Europe/Stockholm. A rerun later in the same week fills the same queue, and
 * the Friday note counts every label given on that week's asks up to the
 * moment it runs, Friday's included.
 */

import { describe, expect, it } from 'vitest';
import { INTENT_ASK_TRACE } from '@/domain/intent-log';
import { readingWeek } from '@/domain/intent-reading';
import { type FakeReadingTrace, createFakeReadingLangfuse } from '@/integrations/langfuse/fake-reading';
import { readWeek } from '@/intent-reading/note';
import { fillReadingQueue } from '@/intent-reading/queue';
import { setUpReading } from '@/intent-reading/setup';

const MONDAY = new Date('2026-11-30T06:00:00.000Z');
const TUESDAY = new Date('2026-12-01T09:00:00.000Z');
const FRIDAY = new Date('2026-12-04T15:00:00.000Z');

const trace = (id: string, at: string, over: Partial<FakeReadingTrace> = {}): FakeReadingTrace => ({
  id,
  name: INTENT_ASK_TRACE,
  at,
  input: 'frys [member] 2 månader',
  intent: 'freeze-subscription',
  ...over,
});

describe('the week a reading covers', () => {
  it('is the ISO week before, Monday to Sunday in Stockholm, whichever day of this week it runs', () => {
    for (const now of [MONDAY, TUESDAY, FRIDAY, new Date('2026-12-06T22:59:00.000Z')]) {
      const week = readingWeek(now);
      expect(week.from.toISOString()).toBe('2026-11-22T23:00:00.000Z');
      expect(week.to.toISOString()).toBe('2026-11-29T23:00:00.000Z');
      expect([week.firstDay, week.lastDay]).toEqual(['2026-11-23', '2026-11-29']);
    }
  });

  it('starts at midnight in Stockholm, not in UTC: half past midnight on Monday is the new week', () => {
    const week = readingWeek(new Date('2026-11-29T23:30:00.000Z'));
    expect([week.firstDay, week.lastDay]).toEqual(['2026-11-23', '2026-11-29']);
  });

  it('keeps whole local days across the change to summer time', () => {
    const week = readingWeek(new Date('2027-04-01T10:00:00.000Z'));
    expect(week.from.toISOString()).toBe('2027-03-21T23:00:00.000Z');
    expect(week.to.toISOString()).toBe('2027-03-28T22:00:00.000Z');
    expect([week.firstDay, week.lastDay]).toEqual(['2027-03-22', '2027-03-28']);
  });
});

describe('filling the queue again the next day', () => {
  const week = [
    trace('reported', '2026-11-28T10:00:00.000Z', { scores: [{ name: 'outcome', value: 'reported' }] }),
    trace('missed', '2026-11-26T10:00:00.000Z', { scores: [{ name: 'missed', value: 'classes' }] }),
    trace('dismissed', '2026-11-23T10:00:00.000Z', { scores: [{ name: 'outcome', value: 'dismissed' }] }),
    trace('plain-a', '2026-11-24T10:00:00.000Z'),
    trace('plain-b', '2026-11-27T10:00:00.000Z'),
    trace('this-week', '2026-11-30T10:00:00.000Z', { scores: [{ name: 'outcome', value: 'dismissed' }] }),
  ];

  it('covers the same week, counts Monday’s asks as already queued and adds nothing past the size', async () => {
    const langfuse = createFakeReadingLangfuse({ traces: week });
    await setUpReading(langfuse);
    await fillReadingQueue(langfuse, { now: MONDAY, size: 4 });
    const queueId = langfuse.queuesNow[0]?.id ?? '';
    const monday = [...(langfuse.itemsNow[queueId] ?? [])];
    expect(monday).toHaveLength(4);
    expect(monday).toContain('dismissed');

    const again = await fillReadingQueue(langfuse, { now: TUESDAY, size: 4 });

    expect(again).toMatchObject({ ok: true, added: [], alreadyQueued: 4, asks: 5 });
    expect(langfuse.itemsNow[queueId]).toEqual(monday);
  });

  it('takes an ask at half past eleven on Sunday night in Stockholm into the week, and one half an hour later into the next', async () => {
    const langfuse = createFakeReadingLangfuse({
      traces: [trace('sunday-late', '2026-11-29T22:30:00.000Z'), trace('monday-early', '2026-11-29T23:30:00.000Z')],
    });
    await setUpReading(langfuse);
    const outcome = await fillReadingQueue(langfuse, { now: TUESDAY, size: 4 });
    expect(outcome.ok && outcome.added.map((queued) => queued.traceId)).toEqual(['sunday-late']);
  });
});

describe('the note on Friday', () => {
  it('counts a label given today, before the note runs, on last week’s ask', async () => {
    const langfuse = createFakeReadingLangfuse({
      traces: [
        trace('read-friday', '2026-11-25T10:00:00.000Z', {
          scores: [{ name: 'wrong-intent', value: '1', at: '2026-12-04T10:00:00.000Z' }],
        }),
        trace('read-tuesday', '2026-11-26T10:00:00.000Z', {
          scores: [{ name: 'wrong-intent', value: '1', at: '2026-12-01T10:00:00.000Z' }],
        }),
      ],
    });
    const outcome = await readWeek(langfuse, FRIDAY);
    expect(outcome).toMatchObject({
      ok: true,
      reading: { from: '2026-11-23', to: '2026-11-29', labels: { 'wrong-intent': 2 } },
    });
  });

  it('leaves out labels and outcomes on this week’s asks, and on asks of the week before', async () => {
    const langfuse = createFakeReadingLangfuse({
      traces: [
        trace('last-week', '2026-11-27T10:00:00.000Z', {
          scores: [
            { name: 'outcome', value: 'confirmed' },
            { name: 'too-slow', value: '1', at: '2026-12-02T10:00:00.000Z' },
          ],
        }),
        trace('this-week', '2026-12-01T10:00:00.000Z', {
          scores: [
            { name: 'outcome', value: 'dismissed' },
            { name: 'missed', value: 'classes' },
            { name: 'too-slow', value: '1', at: '2026-12-02T10:00:00.000Z' },
          ],
        }),
        trace('two-weeks-ago', '2026-11-20T10:00:00.000Z', {
          scores: [{ name: 'too-slow', value: '1', at: '2026-11-24T10:00:00.000Z' }],
        }),
      ],
    });
    const outcome = await readWeek(langfuse, FRIDAY);
    expect(outcome).toMatchObject({
      ok: true,
      reading: { labels: { 'too-slow': 1 }, missedByView: {}, outcomes: { confirmed: 1 } },
    });
    if (outcome.ok) expect(outcome.reading.outcomes).toEqual({ confirmed: 1 });
  });
});
