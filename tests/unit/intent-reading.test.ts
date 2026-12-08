/**
 * The weekly reading of intent box traces (BCPLA-107): the fixed mistake
 * labels, the order the week's queue is read in, the split a phrase from real
 * use takes, and the weekly note. Pure; nothing is sent.
 */

import { describe, expect, it } from 'vitest';
import type { PhraseKind } from '@/domain/intent-evals';
import {
  ADD_TO_PHRASE_SET,
  MISTAKE_LABELS,
  type ReadableAsk,
  type SplitPhrase,
  isLabelled,
  readingSample,
  splitFor,
  weeklyNote,
} from '@/domain/intent-reading';

describe('the mistake labels', () => {
  it('are the seven of the Spec, in its order, ending with add to phrase set', () => {
    expect(MISTAKE_LABELS.map((label) => label.label)).toEqual([
      'Wrong intent',
      'Card for no intent',
      'No card when one was wanted',
      'Wrong field value',
      'Value filled the text lacked',
      'Too slow',
      'Add to phrase set',
    ]);
    expect(MISTAKE_LABELS.at(-1)?.name).toBe(ADD_TO_PHRASE_SET);
  });

  it('each have a distinct name and a description', () => {
    expect(new Set(MISTAKE_LABELS.map((label) => label.name)).size).toBe(MISTAKE_LABELS.length);
    for (const label of MISTAKE_LABELS) expect(label.description.length, label.name).toBeGreaterThan(10);
  });

  it('count a boolean score as given when Langfuse lists it as 1 or True', () => {
    expect(isLabelled('1')).toBe(true);
    expect(isLabelled('True')).toBe(true);
    expect(isLabelled('true')).toBe(true);
    expect(isLabelled('0')).toBe(false);
    expect(isLabelled('False')).toBe(false);
  });
});

const ask = (traceId: string, day: number, over: Partial<ReadableAsk> = {}): ReadableAsk => ({
  traceId,
  at: `2026-11-${String(day).padStart(2, '0')}T09:00:00.000Z`,
  outcome: null,
  missed: false,
  ...over,
});

describe("the week's reading queue", () => {
  const asks: ReadableAsk[] = [
    ask('confirmed-1', 23, { outcome: 'confirmed' }),
    ask('dismissed-late', 27, { outcome: 'dismissed' }),
    ask('missed-1', 25, { missed: true }),
    ask('reported-late', 28, { outcome: 'reported' }),
    ask('corrected-early', 24, { outcome: 'corrected' }),
    ask('plain-1', 24),
    ask('reported-early', 23, { outcome: 'reported' }),
    ask('plain-2', 26),
    ask('plain-3', 26),
  ];

  it('takes reported asks first, then missed, then dismissed and corrected, each oldest first, then the rest', () => {
    const queue = readingSample(asks, 9, '2026-11-30');
    expect(queue.slice(0, 5)).toEqual([
      { traceId: 'reported-early', reason: 'reported' },
      { traceId: 'reported-late', reason: 'reported' },
      { traceId: 'missed-1', reason: 'missed' },
      { traceId: 'corrected-early', reason: 'dismissed-or-corrected' },
      { traceId: 'dismissed-late', reason: 'dismissed-or-corrected' },
    ]);
    expect(queue.slice(5).map((queued) => queued.reason)).toEqual(['sample', 'sample', 'sample', 'sample']);
    expect(new Set(queue.slice(5).map((queued) => queued.traceId))).toEqual(
      new Set(['confirmed-1', 'plain-1', 'plain-2', 'plain-3']),
    );
  });

  it('holds the size asked for, filling up with a sample of the rest', () => {
    const queue = readingSample(asks, 7, '2026-11-30');
    expect(queue).toHaveLength(7);
    expect(queue.filter((queued) => queued.reason === 'sample')).toHaveLength(2);
  });

  it('takes every reported ask even past the size', () => {
    const queue = readingSample(asks, 1, '2026-11-30');
    expect(queue).toEqual([
      { traceId: 'reported-early', reason: 'reported' },
      { traceId: 'reported-late', reason: 'reported' },
    ]);
  });

  it('draws the same sample from the same seed, and another from another seed', () => {
    const many = Array.from({ length: 200 }, (_, i) => ask(`plain-${i}`, 20 + (i % 7)));
    const first = readingSample(many, 20, '2026-11-30');
    expect(readingSample(many, 20, '2026-11-30')).toEqual(first);
    expect(readingSample(many, 20, '2026-12-07')).not.toEqual(first);
    expect(new Set(first.map((queued) => queued.traceId)).size).toBe(20);
  });

  it('is empty for a week with no asks', () => {
    expect(readingSample([], 20, '2026-11-30')).toEqual([]);
  });
});

describe('the split of a phrase from real use', () => {
  const cell = (lang: string, kind: PhraseKind, tuning: number, heldOut: number): SplitPhrase[] => [
    ...Array.from({ length: tuning }, () => ({ lang, kind, split: 'tuning' as const })),
    ...Array.from({ length: heldOut }, () => ({ lang, kind, split: 'held-out' as const })),
  ];

  it('is held-out when its language and kind has fewer than a third held out with it', () => {
    // 42 full phrases, 14 held out; the 43rd makes a third 14.3, so it is tuning; at 44 a third is 14.7, held out.
    expect(splitFor(cell('sv', 'full', 28, 14), 'sv', 'full')).toBe('tuning');
    expect(splitFor(cell('sv', 'full', 29, 14), 'sv', 'full')).toBe('held-out');
  });

  it('counts only its own language and kind', () => {
    const phrases = [...cell('sv', 'full', 0, 30), ...cell('en', 'full', 30, 0), ...cell('sv', 'unusual', 2, 0)];
    expect(splitFor(phrases, 'sv', 'unusual')).toBe('held-out');
    expect(splitFor(phrases, 'en', 'full')).toBe('held-out');
    expect(splitFor(phrases, 'fi', 'nonsense')).toBe('tuning');
  });

  it('keeps every cell within one phrase of a third held out however many are added', () => {
    let phrases: SplitPhrase[] = cell('da', 'view', 15, 7);
    for (let added = 0; added < 40; added += 1) {
      phrases = [...phrases, { lang: 'da', kind: 'view', split: splitFor(phrases, 'da', 'view') }];
      const heldOut = phrases.filter((phrase) => phrase.split === 'held-out').length;
      expect(Math.abs(heldOut - phrases.length / 3), `${phrases.length} phrases`).toBeLessThanOrEqual(1);
    }
  });
});

describe('the weekly note', () => {
  const note = weeklyNote({
    from: '2026-11-23',
    to: '2026-11-29',
    labels: { 'wrong-intent': 3, 'add-to-phrase-set': 2, 'too-slow': 1 },
    missedByView: { classes: 4, payments: 1 },
    outcomes: { confirmed: 40, corrected: 5, dismissed: 7, reported: 2 },
  });

  it('names the week', () => {
    expect(note).toContain('2026-11-23 to 2026-11-29');
  });

  it('counts every mistake label, with none as 0', () => {
    expect(note).toContain('| Wrong intent | 3 |');
    expect(note).toContain('| Card for no intent | 0 |');
    expect(note).toContain('| Add to phrase set | 2 |');
    for (const label of MISTAKE_LABELS) expect(note).toContain(`| ${label.label} |`);
  });

  it('counts missed asks per view, most first, and the outcomes', () => {
    expect(note.indexOf('| classes | 4 |')).toBeLessThan(note.indexOf('| payments | 1 |'));
    expect(note).toContain('| reported | 2 |');
    expect(note).toContain('| confirmed | 40 |');
  });

  it('says so when no ask was missed', () => {
    const quiet = weeklyNote({ from: '2026-11-23', to: '2026-11-29', labels: {}, missedByView: {}, outcomes: {} });
    expect(quiet).toContain('No missed asks.');
  });
});
