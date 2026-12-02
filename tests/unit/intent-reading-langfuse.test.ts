/**
 * The weekly reading's scripts against Langfuse (BCPLA-107): setting up the
 * mistake labels and the queue, filling the week's queue, turning traces
 * labelled "add to phrase set" into phrase drafts, adding completed drafts to
 * the phrase set, and the week's counts. Langfuse is the in-memory fake, or an
 * injected request for the live client's shapes; nothing is sent.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PlainDate } from '@/domain/dates';
import type { Phrase } from '@/domain/intent-evals';
import { INTENT_ASK_TRACE } from '@/domain/intent-log';
import { ADD_TO_PHRASE_SET, MISTAKE_LABELS, READING_QUEUE } from '@/domain/intent-reading';
import type { LangfuseRequest } from '@/integrations';
import { type FakeReadingTrace, createFakeReadingLangfuse } from '@/integrations/langfuse/fake-reading';
import { createReadingLangfuse } from '@/integrations/langfuse/reading';
import { MASK, type PhraseDraft, addDrafts, draftsFromLangfuse, phraseDraft, phraseSetFile, unmask } from '@/intent-reading/drafts';
import { readWeek } from '@/intent-reading/note';
import { fillReadingQueue } from '@/intent-reading/queue';
import { setUpReading } from '@/intent-reading/setup';

const NOW = new Date('2026-11-30T06:00:00.000Z');

describe('setting up the weekly reading in Langfuse', () => {
  it('creates a boolean score config per mistake label and the queue scored with them', async () => {
    const langfuse = createFakeReadingLangfuse();
    const outcome = await setUpReading(langfuse);

    expect(outcome.ok).toBe(true);
    expect(langfuse.configsNow.map((config) => [config.name, config.dataType])).toEqual(
      MISTAKE_LABELS.map((label) => [label.name, 'BOOLEAN']),
    );
    expect(langfuse.queuesNow).toHaveLength(1);
    const [queue] = langfuse.queuesNow;
    expect(queue?.name).toBe(READING_QUEUE);
    expect(queue?.scoreConfigIds).toEqual(langfuse.configsNow.map((config) => config.id));
  });

  it('changes nothing when run again', async () => {
    const langfuse = createFakeReadingLangfuse();
    await setUpReading(langfuse);
    const writes = langfuse.writes.length;

    const again = await setUpReading(langfuse);

    expect(langfuse.writes).toHaveLength(writes);
    expect(again).toMatchObject({ ok: true, created: [], problems: [] });
    if (again.ok) expect(again.unchanged).toHaveLength(MISTAKE_LABELS.length + 1);
  });

  it('creates only what is missing, and leaves a label kept under another type for a person to fix', async () => {
    const langfuse = createFakeReadingLangfuse({
      scoreConfigs: [
        { id: 'kept', name: 'wrong-intent', dataType: 'BOOLEAN', description: null, isArchived: false },
        { id: 'odd', name: 'too-slow', dataType: 'NUMERIC', description: null, isArchived: false },
        { id: 'gone', name: 'wrong-field-value', dataType: 'BOOLEAN', description: null, isArchived: true },
      ],
    });
    const outcome = await setUpReading(langfuse);

    expect(langfuse.writes).not.toContain('createScoreConfig wrong-intent');
    expect(langfuse.writes).not.toContain('createScoreConfig too-slow');
    expect(langfuse.writes).toContain('createScoreConfig wrong-field-value');
    expect(outcome.ok && outcome.problems.some((problem) => problem.includes('too-slow'))).toBe(true);
  });

  it('says what failed when Langfuse cannot be reached, and creates nothing', async () => {
    const langfuse = createFakeReadingLangfuse({ unavailable: true });
    const outcome = await setUpReading(langfuse);
    expect(outcome.ok).toBe(false);
    expect(langfuse.writes).toEqual([]);
  });
});

const trace = (id: string, at: string, over: Partial<FakeReadingTrace> = {}): FakeReadingTrace => ({
  id,
  name: INTENT_ASK_TRACE,
  at,
  input: 'frys [member] 2 månader',
  intent: 'freeze-subscription',
  ...over,
});

describe("filling the week's queue", () => {
  const week = [
    trace('old', '2026-11-20T10:00:00.000Z', { scores: [{ name: 'outcome', value: 'reported' }] }),
    trace('plain-a', '2026-11-24T10:00:00.000Z'),
    trace('reported', '2026-11-28T10:00:00.000Z', { scores: [{ name: 'outcome', value: 'reported' }] }),
    trace('missed', '2026-11-26T10:00:00.000Z', { scores: [{ name: 'missed', value: 'classes' }] }),
    trace('dismissed', '2026-11-25T10:00:00.000Z', { scores: [{ name: 'outcome', value: 'dismissed' }] }),
    trace('plain-b', '2026-11-27T10:00:00.000Z', { scores: [{ name: 'outcome', value: 'confirmed' }] }),
    trace('measurement', '2026-11-27T10:00:00.000Z', { name: 'intent.measure' }),
  ];

  it("adds the last seven days' asks in reading order, up to the week's size", async () => {
    const langfuse = createFakeReadingLangfuse({ traces: week });
    await setUpReading(langfuse);

    const outcome = await fillReadingQueue(langfuse, { now: NOW, size: 4 });

    expect(outcome.ok).toBe(true);
    const queueId = langfuse.queuesNow[0]?.id ?? '';
    const queued = langfuse.itemsNow[queueId] ?? [];
    expect(queued.slice(0, 3)).toEqual(['reported', 'missed', 'dismissed']);
    expect(queued).toHaveLength(4);
    expect(['plain-a', 'plain-b']).toContain(queued[3]);
    expect(queued).not.toContain('old');
    expect(queued).not.toContain('measurement');
  });

  it('adds nothing more when run again in the same week', async () => {
    const langfuse = createFakeReadingLangfuse({ traces: week });
    await setUpReading(langfuse);
    await fillReadingQueue(langfuse, { now: NOW, size: 4 });
    const writes = langfuse.writes.length;

    const again = await fillReadingQueue(langfuse, { now: NOW, size: 4 });

    expect(langfuse.writes).toHaveLength(writes);
    expect(again).toMatchObject({ ok: true, added: [], alreadyQueued: 4 });
  });

  it('asks for the setup first when the queue is not there', async () => {
    const outcome = await fillReadingQueue(createFakeReadingLangfuse({ traces: week }), { now: NOW, size: 20 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.message).toContain('setup');
  });
});

describe('a phrase draft from a trace labelled add to phrase set', () => {
  const labelled = trace('4f1c0b9e-1111-4222-8333-944455556666', '2026-11-12T22:30:00.000Z', {
    input: 'frys [member] 2 mån, ring [phone] eller mejla [email], kort [card]',
    scores: [
      { name: ADD_TO_PHRASE_SET, value: '1' },
      { name: 'wrong-intent', value: '1' },
      { name: 'outcome', value: 'dismissed' },
    ],
  });

  it('replaces each mask with a seed value and leaves no masked text', async () => {
    const outcome = await draftsFromLangfuse(createFakeReadingLangfuse({ traces: [labelled] }), {
      now: NOW,
      lang: 'sv',
      phrases: [],
    });

    expect(outcome.ok).toBe(true);
    const draft = outcome.ok ? outcome.drafts[0] : undefined;
    expect(draft).toBeDefined();
    const text = draft?.text ?? '';
    expect(text).not.toMatch(MASK);
    expect(text).not.toContain('[');
    expect(text).toMatch(/^frys \p{Lu}\p{L}+ \p{Lu}\p{L}+ 2 mån, ring \+46\d+ eller mejla [a-z.0-9]+@[a-z.]+ ?, kort card_[a-z0-9]{7}$/u);
  });

  it('takes the trace day as its source, and keeps where it came from', async () => {
    const outcome = await draftsFromLangfuse(createFakeReadingLangfuse({ traces: [labelled] }), {
      now: NOW,
      lang: 'sv',
      phrases: [],
    });
    const draft = outcome.ok ? outcome.drafts[0] : undefined;
    expect(draft).toMatchObject({
      source: '2026-11-12',
      traceId: labelled.id,
      answered: 'freeze-subscription',
      outcome: 'dismissed',
      lang: 'sv',
      kind: null,
      expect: null,
      mustPass: null,
    });
    expect(draft?.labels).toEqual([ADD_TO_PHRASE_SET, 'wrong-intent']);
  });

  it('takes only traces labelled true in the last 30 days, each once, oldest first', async () => {
    const langfuse = createFakeReadingLangfuse({
      traces: [
        trace('later', '2026-11-20T10:00:00.000Z', { input: 'visa [member]', scores: [{ name: ADD_TO_PHRASE_SET, value: '1' }] }),
        trace('earlier', '2026-11-05T10:00:00.000Z', { input: 'frys [member]', scores: [{ name: ADD_TO_PHRASE_SET, value: 'True' }] }),
        trace('unticked', '2026-11-21T10:00:00.000Z', { scores: [{ name: ADD_TO_PHRASE_SET, value: '0' }] }),
        trace('too-old', '2026-10-25T10:00:00.000Z', { scores: [{ name: ADD_TO_PHRASE_SET, value: '1', at: '2026-11-02T10:00:00.000Z' }] }),
        trace('other-label', '2026-11-22T10:00:00.000Z', { scores: [{ name: 'too-slow', value: '1' }] }),
      ],
    });
    const outcome = await draftsFromLangfuse(langfuse, { now: NOW, lang: null, phrases: [] });
    expect(outcome.ok && outcome.drafts.map((draft) => draft.traceId)).toEqual(['earlier', 'later']);
  });

  it('is the same draft every time, so one already in the phrase set is not drafted again', async () => {
    const langfuse = createFakeReadingLangfuse({ traces: [labelled] });
    const first = await draftsFromLangfuse(langfuse, { now: NOW, lang: 'sv', phrases: [] });
    const text = first.ok ? (first.drafts[0]?.text ?? '') : '';

    const again = await draftsFromLangfuse(langfuse, { now: NOW, lang: 'sv', phrases: [{ text }] });

    expect(again).toMatchObject({ ok: true, drafts: [], alreadyPhrases: 1 });
  });

  it('draws names from the pool of the language', () => {
    expect(unmask('[member]', 'seed', 'fi')).toMatch(/^(Mikko|Laura|Juha|Anni|Ville|Sanna|Antti|Elina|Jukka|Riikka|Timo|Katri|Petri|Heidi|Janne|Noora|Tuomas|Suvi|Olli|Emmi|Aleksi|Iida|Eero|Milla|Joonas|Veera) /);
    expect(unmask('ring [phone]', 'seed', 'no')).toMatch(/^ring \+479\d{7}$/);
  });

  it('gives each mask its own person', () => {
    const [first, second] = unmask('[member] och [member]', 'seed', 'sv').split(' och ');
    expect(first).not.toBe(second);
  });

  it('is no draft for a trace without text', () => {
    expect(phraseDraft({ id: 't', at: '2026-11-12T10:00:00.000Z', input: null, intent: null, scores: [] }, 'sv')).toBeNull();
  });
});

const completed = (over: Partial<PhraseDraft> = {}): PhraseDraft => ({
  traceId: 't-1',
  labels: [ADD_TO_PHRASE_SET],
  answered: 'show-subscription',
  outcome: 'dismissed',
  lang: 'sv',
  kind: 'full',
  text: 'frys Erik Holm två månader',
  expect: 'freeze-subscription',
  mustPass: true,
  source: '2026-11-12' as PlainDate,
  ...over,
});

const written = (text: string, split: Phrase['split']): Phrase => ({
  lang: 'sv',
  kind: 'full',
  text,
  expect: 'freeze-subscription',
  mustPass: true,
  source: 'written',
  split,
});

describe('adding completed drafts to the phrase set', () => {
  it('appends a completed draft as a phrase, with its source and only the phrase fields', () => {
    const outcome = addDrafts([written('frys anna', 'tuning')], [completed()]);
    expect(outcome.refused).toEqual([]);
    expect(outcome.added).toEqual([
      {
        lang: 'sv',
        kind: 'full',
        text: 'frys Erik Holm två månader',
        expect: 'freeze-subscription',
        mustPass: true,
        source: '2026-11-12',
        split: 'held-out',
      },
    ]);
    expect(outcome.phrases.at(-1)).toEqual(outcome.added[0]);
  });

  it('keeps about a third of a language and kind held out as drafts are added', () => {
    const outcome = addDrafts(
      [written('a', 'tuning'), written('b', 'tuning'), written('c', 'held-out')],
      [completed({ text: 'frys x' }), completed({ text: 'frys y' }), completed({ text: 'frys z' })],
    );
    expect(outcome.added.map((phrase) => phrase.split)).toEqual(['tuning', 'held-out', 'tuning']);
  });

  it('refuses a draft not yet completed, one still masked, one with a card kind and no intent, and a repeat', () => {
    const outcome = addDrafts(
      [written('frys anna', 'tuning')],
      [
        completed({ text: 'one', lang: null }),
        completed({ text: 'two', kind: null }),
        completed({ text: 'three', mustPass: null }),
        completed({ text: 'frys [member]' }),
        completed({ text: 'five', expect: null }),
        completed({ text: 'frys anna' }),
      ],
    );
    expect(outcome.added).toEqual([]);
    expect(outcome.refused.map((refused) => refused.text)).toEqual(['one', 'two', 'three', 'frys [member]', 'five', 'frys anna']);
  });

  it('writes the phrase set file as it is committed, one phrase a line', () => {
    const file = readFileSync('tests/intent-phrases/phrases.json', 'utf8');
    const set = JSON.parse(file) as { about: string; phrases: Phrase[] };
    expect(phraseSetFile(set.about, set.phrases)).toBe(file);
  });
});

describe("the week's counts for the note", () => {
  it('counts the labels given true, the missed asks per view and the outcomes of the last seven days', async () => {
    const langfuse = createFakeReadingLangfuse({
      traces: [
        trace('a', '2026-11-25T10:00:00.000Z', { scores: [{ name: 'wrong-intent', value: '1' }, { name: 'outcome', value: 'reported' }] }),
        trace('b', '2026-11-26T10:00:00.000Z', { scores: [{ name: 'wrong-intent', value: '1' }, { name: 'too-slow', value: '0' }] }),
        trace('c', '2026-11-27T10:00:00.000Z', { scores: [{ name: 'missed', value: 'classes' }] }),
        trace('d', '2026-11-28T10:00:00.000Z', { scores: [{ name: 'missed', value: 'classes' }, { name: 'outcome', value: 'confirmed' }] }),
        trace('e', '2026-11-10T10:00:00.000Z', { scores: [{ name: 'wrong-intent', value: '1' }] }),
      ],
    });
    const outcome = await readWeek(langfuse, NOW);
    expect(outcome).toMatchObject({
      ok: true,
      reading: {
        from: '2026-11-23',
        to: '2026-11-29',
        labels: { 'wrong-intent': 2, 'too-slow': 0 },
        missedByView: { classes: 2 },
        outcomes: { reported: 1, confirmed: 1 },
      },
    });
  });
});

describe('the live reading client', () => {
  type Call = { method: string; path: string; body?: unknown };

  function scripted(answers: Record<string, unknown>): { request: LangfuseRequest; calls: Call[] } {
    const calls: Call[] = [];
    const request: LangfuseRequest = async (method, path, body) => {
      calls.push({ method, path, ...(body === undefined ? {} : { body }) });
      const key = `${method} ${path.split('?')[0] ?? ''}`;
      return key in answers ? { ok: true, status: 200, body: answers[key] } : { ok: false, message: `Langfuse answered 404.`, status: 404 };
    };
    return { request, calls };
  }

  it('creates a boolean score config through the score-configs endpoint', async () => {
    const { request, calls } = scripted({
      'POST /api/public/score-configs': { id: 'c1', name: 'wrong-intent', dataType: 'BOOLEAN', description: 'x', isArchived: false },
    });
    const created = await createReadingLangfuse(request).createScoreConfig({ name: 'wrong-intent', dataType: 'BOOLEAN', description: 'x' });
    expect(created).toEqual({ ok: true, value: { id: 'c1', name: 'wrong-intent', dataType: 'BOOLEAN', description: 'x', isArchived: false } });
    expect(calls).toEqual([
      { method: 'POST', path: '/api/public/score-configs', body: { name: 'wrong-intent', dataType: 'BOOLEAN', description: 'x' } },
    ]);
  });

  it('reads every page of a listing', async () => {
    const pages: Record<string, unknown> = {};
    const calls: string[] = [];
    const request: LangfuseRequest = async (_method, path) => {
      calls.push(path);
      const page = new URLSearchParams(path.split('?')[1]).get('page');
      pages.x = page === '1'
        ? { data: [{ id: 'q1', name: 'a', description: null, scoreConfigIds: [] }], meta: { totalPages: 2 } }
        : { data: [{ id: 'q2', name: 'b', description: null, scoreConfigIds: ['c1'] }], meta: { totalPages: 2 } };
      return { ok: true, status: 200, body: pages.x };
    };
    const listed = await createReadingLangfuse(request).queues();
    expect(listed.ok && listed.value.map((queue) => queue.id)).toEqual(['q1', 'q2']);
    expect(calls).toHaveLength(2);
    expect(calls.every((path) => path.startsWith('/api/public/annotation-queues?'))).toBe(true);
  });

  it('adds a trace to a queue as a TRACE item', async () => {
    const { request, calls } = scripted({ 'POST /api/public/annotation-queues/q1/items': { id: 'i1' } });
    const added = await createReadingLangfuse(request).addQueueItem('q1', 'trace-1');
    expect(added).toEqual({ ok: true, value: null });
    expect(calls[0]?.body).toEqual({ objectId: 'trace-1', objectType: 'TRACE' });
  });

  it('reads a trace with its masked text, first intent and scores, a boolean as 1 or 0', async () => {
    const { request } = scripted({
      'GET /api/public/traces/t1': {
        id: 't1',
        timestamp: '2026-11-12T22:30:00.000Z',
        input: 'frys [member]',
        metadata: { intent: 'freeze-subscription' },
        scores: [
          { name: 'add-to-phrase-set', dataType: 'BOOLEAN', value: 1, stringValue: 'True' },
          { name: 'outcome', dataType: 'CATEGORICAL', value: 0, stringValue: 'dismissed' },
        ],
      },
    });
    const read = await createReadingLangfuse(request).trace('t1');
    expect(read).toEqual({
      ok: true,
      value: {
        id: 't1',
        at: '2026-11-12T22:30:00.000Z',
        input: 'frys [member]',
        intent: 'freeze-subscription',
        scores: [
          { name: 'add-to-phrase-set', value: '1' },
          { name: 'outcome', value: 'dismissed' },
        ],
      },
    });
  });

  it('creates a queue scored with the given configs through the annotation-queues endpoint', async () => {
    const { request, calls } = scripted({
      'POST /api/public/annotation-queues': { id: 'q1', name: 'weekly', description: 'd', scoreConfigIds: ['c1', 2] },
    });
    const created = await createReadingLangfuse(request).createQueue({ name: 'weekly', description: 'd', scoreConfigIds: ['c1'] });
    expect(created).toEqual({ ok: true, value: { id: 'q1', name: 'weekly', description: 'd', scoreConfigIds: ['c1'] } });
    expect(calls).toEqual([
      { method: 'POST', path: '/api/public/annotation-queues', body: { name: 'weekly', description: 'd', scoreConfigIds: ['c1'] } },
    ]);
  });

  it('says so when the new queue comes back in a shape nobody can read, and passes on a failure', async () => {
    const { request } = scripted({ 'POST /api/public/annotation-queues': { name: 'no id' } });
    expect(await createReadingLangfuse(request).createQueue({ name: 'weekly', description: 'd', scoreConfigIds: [] })).toEqual({
      ok: false,
      message: 'Langfuse answered the new queue in a shape nobody can read.',
    });
    const down = scripted({}).request;
    expect(await createReadingLangfuse(down).createQueue({ name: 'weekly', description: 'd', scoreConfigIds: [] })).toMatchObject({
      ok: false,
    });
  });

  it("lists a queue's trace ids, passing over rows without one", async () => {
    const { request, calls } = scripted({
      'GET /api/public/annotation-queues/q%201/items': { data: [{ objectId: 't1' }, { id: 'x' }, { objectId: 't2' }], meta: { totalPages: 1 } },
    });
    expect(await createReadingLangfuse(request).queueItems('q 1')).toEqual({ ok: true, value: ['t1', 't2'] });
    expect(calls[0]?.path.startsWith('/api/public/annotation-queues/q%201/items?')).toBe(true);
  });

  it('lists scores of a name since an instant, each value as text', async () => {
    const { request, calls } = scripted({
      'GET /api/public/scores': {
        data: [
          { traceId: 't1', timestamp: '2026-11-25T08:00:00.000Z', dataType: 'BOOLEAN', value: 1 },
          { traceId: 't2', timestamp: '2026-11-26T08:00:00.000Z', dataType: 'CATEGORICAL', value: 0, stringValue: 'reported' },
          { traceId: 't3', timestamp: '2026-11-27T08:00:00.000Z', dataType: 'BOOLEAN', stringValue: 'True' },
          { traceId: 't4', timestamp: '2026-11-27T09:00:00.000Z', dataType: 'NUMERIC' },
          { traceId: 't5' },
        ],
        meta: { totalPages: 1 },
      },
    });
    const listed = await createReadingLangfuse(request).scores({ name: 'outcome', from: NOW });
    expect(listed).toEqual({
      ok: true,
      value: [
        { traceId: 't1', name: 'outcome', value: '1', at: '2026-11-25T08:00:00.000Z' },
        { traceId: 't2', name: 'outcome', value: 'reported', at: '2026-11-26T08:00:00.000Z' },
        { traceId: 't3', name: 'outcome', value: 'True', at: '2026-11-27T08:00:00.000Z' },
      ],
    });
    const search = new URLSearchParams(calls[0]?.path.split('?')[1]);
    expect(search.get('name')).toBe('outcome');
    expect(search.get('fromTimestamp')).toBe(NOW.toISOString());
  });

  it('lists traces of a name since an instant, oldest first, passing over rows without an id or a timestamp', async () => {
    const { request, calls } = scripted({
      'GET /api/public/traces': {
        data: [{ id: 't1', timestamp: '2026-11-25T08:00:00.000Z' }, { id: 't2' }, { timestamp: '2026-11-26T08:00:00.000Z' }],
        meta: { totalPages: 1 },
      },
    });
    const listed = await createReadingLangfuse(request).traces({ name: INTENT_ASK_TRACE, from: NOW });
    expect(listed).toEqual({ ok: true, value: [{ id: 't1', at: '2026-11-25T08:00:00.000Z' }] });
    const search = new URLSearchParams(calls[0]?.path.split('?')[1]);
    expect(search.get('name')).toBe(INTENT_ASK_TRACE);
    expect(search.get('fromTimestamp')).toBe(NOW.toISOString());
    expect(search.get('orderBy')).toBe('timestamp.asc');
  });

  it('passes on what Langfuse said when a call fails', async () => {
    const { request } = scripted({});
    expect(await createReadingLangfuse(request).scoreConfigs()).toEqual({ ok: false, message: 'Langfuse answered 404.' });
  });
});
