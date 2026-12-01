/**
 * The live trace log (BCPLA-98, ADR-0010): the Langfuse client and what
 * selects it over the fake.
 *
 * Nothing here reaches Langfuse: the client gets an injected `fetch` that
 * answers in the shape of Langfuse's public API, and the keys are made-up
 * strings.
 */

import { describe, expect, it } from 'vitest';
import type { IntentTrace } from '@/domain/intent-log';
import { createIntegrations, createLangfuseRequest, createLiveTraceLog, langfuseKeys } from '@/integrations';

const KEYS = { baseUrl: 'https://langfuse.test', publicKey: 'pk-test', secretKey: 'sk-test' };
const BASIC = `Basic ${Buffer.from('pk-test:sk-test').toString('base64')}`;

const TRACE: IntentTrace = {
  id: 'trace-1',
  name: 'intent.ask',
  at: '2026-08-26T08:00:00.000Z',
  userId: 'ten_000000b',
  input: 'freeze [member] 2 months',
  output: [
    {
      intent: 'freeze-subscription',
      probability: 0.91,
      fields: [{ id: 'member', state: 'filled', value: '[member]', candidates: [] }],
      refused: false,
    },
  ],
  metadata: {
    staff_user_id: 'usr_0000007',
    available: true,
    intent: 'freeze-subscription',
    field_states: { 'freeze-subscription': { member: 'filled' } },
    model_versions: { decide: 'jev-1.14.0', read: 'deepseek-v4.1-flash-1017' },
  },
  calls: [
    { model: 'decide', version: 'jev-1.14.0', engine: 'live-intent-engine', ok: true, tokens: 212, elapsedMs: 140 },
    {
      model: 'read',
      version: 'deepseek-v4.1-flash-1017',
      engine: 'live-intent-engine',
      ok: false,
      reason: 'unavailable',
      status: 429,
      tokens: null,
      elapsedMs: 31,
    },
  ],
};

interface Sent {
  readonly url: string;
  readonly init: RequestInit;
  readonly body: Record<string, unknown> | null;
}

/** A `fetch` that answers from `respond` and remembers what it was sent. */
function recordingFetch(respond: (sent: Sent) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const send = async (url: string, init: RequestInit): Promise<Response> => {
    const body = init.body === undefined ? null : (JSON.parse(String(init.body)) as Record<string, unknown>);
    const call = { url, init, body };
    sent.push(call);
    return respond(call);
  };
  return { sent, send };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A `fetch` that never answers until its signal aborts, like a Langfuse that hangs. */
function hangingFetch(_url: string, init: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const signal = init.signal as AbortSignal;
    const fail = (): void => reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
    if (signal.aborted) fail();
    else signal.addEventListener('abort', fail, { once: true });
  });
}

const INGESTED = { successes: [{ id: 'trace-1-trace', status: 201 }], errors: [] };

describe('sending a trace to Langfuse', () => {
  it('posts one ingestion batch with the keys as basic auth', async () => {
    const { sent, send } = recordingFetch(() => json(INGESTED, 207));
    const outcome = await createLiveTraceLog({ ...KEYS, fetch: send }).send(TRACE);

    expect(outcome).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('https://langfuse.test/api/public/ingestion');
    expect(sent[0]?.init.method).toBe('POST');
    expect(new Headers(sent[0]?.init.headers).get('authorization')).toBe(BASIC);
  });

  it('creates the trace with the tenant id as userId and the rest as metadata', async () => {
    const { sent, send } = recordingFetch(() => json(INGESTED, 207));
    await createLiveTraceLog({ ...KEYS, fetch: send }).send(TRACE);

    const batch = sent[0]?.body?.batch as Record<string, unknown>[];
    expect(batch[0]).toEqual({
      id: 'trace-1-trace',
      timestamp: '2026-08-26T08:00:00.000Z',
      type: 'trace-create',
      body: {
        id: 'trace-1',
        timestamp: '2026-08-26T08:00:00.000Z',
        name: 'intent.ask',
        userId: 'ten_000000b',
        input: 'freeze [member] 2 months',
        output: TRACE.output,
        metadata: TRACE.metadata,
      },
    });
  });

  it('adds a generation per model call, with the pinned version as the model', async () => {
    const { sent, send } = recordingFetch(() => json(INGESTED, 207));
    await createLiveTraceLog({ ...KEYS, fetch: send }).send(TRACE);

    const batch = sent[0]?.body?.batch as Record<string, unknown>[];
    expect(batch).toHaveLength(3);
    expect(batch[1]).toEqual({
      id: 'trace-1-decide-0',
      timestamp: '2026-08-26T08:00:00.000Z',
      type: 'generation-create',
      body: {
        id: 'trace-1-decide-0',
        traceId: 'trace-1',
        name: 'decide',
        startTime: '2026-08-26T08:00:00.000Z',
        endTime: '2026-08-26T08:00:00.140Z',
        model: 'jev-1.14.0',
        level: 'DEFAULT',
        usage: { total: 212 },
        metadata: { engine: 'live-intent-engine', elapsed_ms: 140 },
      },
    });
    expect(batch[2]).toMatchObject({
      type: 'generation-create',
      body: { name: 'read', level: 'ERROR', statusMessage: 'unavailable (429)' },
    });
  });

  it('is a failure, not an exception, when Langfuse answers an error', async () => {
    const { send } = recordingFetch(() => json({ message: 'Invalid credentials' }, 401));

    await expect(createLiveTraceLog({ ...KEYS, fetch: send }).send(TRACE)).resolves.toEqual({
      ok: false,
      message: 'Langfuse answered 401.',
    });
  });

  it('is a failure when Langfuse refuses an event of the batch', async () => {
    const { send } = recordingFetch(() => json({ successes: [], errors: [{ id: 'trace-1-trace', status: 400 }] }, 207));

    await expect(createLiveTraceLog({ ...KEYS, fetch: send }).send(TRACE)).resolves.toMatchObject({ ok: false });
  });

  it('is a failure when Langfuse cannot be reached', async () => {
    const send = (): Promise<Response> => Promise.reject(new Error('ECONNREFUSED'));

    await expect(createLiveTraceLog({ ...KEYS, fetch: send }).send(TRACE)).resolves.toEqual({
      ok: false,
      message: 'Langfuse could not be reached or read.',
    });
  });

  it('gives up on a Langfuse that does not answer in time', async () => {
    const outcome = await createLiveTraceLog({ ...KEYS, fetch: hangingFetch, timeoutMs: 20 }).send(TRACE);

    expect(outcome).toEqual({ ok: false, message: 'Langfuse did not answer in time.' });
  });

  it('never puts a key in a failure', async () => {
    const { send } = recordingFetch(() => json({ message: 'pk-test sk-test' }, 500));
    const outcome = await createLiveTraceLog({ ...KEYS, fetch: send }).send(TRACE);

    expect(JSON.stringify(outcome)).not.toContain('sk-test');
    expect(JSON.stringify(outcome)).not.toContain('pk-test');
  });
});

describe('listing traces before an instant', () => {
  const BEFORE = new Date('2026-03-01T02:00:00.000Z');

  it('asks for the name and the instant, and reads id, name, timestamp and tenant', async () => {
    const { sent, send } = recordingFetch(() =>
      json({
        data: [{ id: 't1', name: 'intent.ask', timestamp: '2026-01-15T10:00:00.000Z', userId: 'ten_000000b' }],
        meta: { page: 1, limit: 100, totalItems: 1, totalPages: 1 },
      }),
    );
    const outcome = await createLiveTraceLog({ ...KEYS, fetch: send }).tracesBefore({ name: 'intent.ask', before: BEFORE });

    expect(outcome).toEqual({ ok: true, traces: [{ id: 't1', name: 'intent.ask', at: '2026-01-15T10:00:00.000Z', userId: 'ten_000000b' }] });
    const url = new URL(sent[0]?.url ?? '');
    expect(sent[0]?.init.method).toBe('GET');
    expect(url.pathname).toBe('/api/public/traces');
    expect(url.searchParams.get('name')).toBe('intent.ask');
    expect(url.searchParams.get('toTimestamp')).toBe('2026-03-01T02:00:00.000Z');
    expect(url.searchParams.get('limit')).toBe('100');
    expect(new Headers(sent[0]?.init.headers).get('authorization')).toBe(BASIC);
  });

  it('reads every page', async () => {
    const { sent, send } = recordingFetch(({ url }) => {
      const page = Number(new URL(url).searchParams.get('page'));
      return json({
        data: [{ id: `t${page}`, name: 'intent.ask', timestamp: '2026-01-15T10:00:00.000Z' }],
        meta: { page, limit: 100, totalItems: 3, totalPages: 3 },
      });
    });
    const outcome = await createLiveTraceLog({ ...KEYS, fetch: send }).tracesBefore({ name: 'intent.ask', before: BEFORE });

    expect(sent).toHaveLength(3);
    expect(outcome).toMatchObject({ ok: true, traces: [{ id: 't1' }, { id: 't2' }, { id: 't3' }] });
  });

  it('is a failure when Langfuse answers an error or a shape nobody can read', async () => {
    const down = recordingFetch(() => json({}, 503));
    const odd = recordingFetch(() => json({ traces: [] }));
    const query = { name: 'intent.ask', before: BEFORE };

    await expect(createLiveTraceLog({ ...KEYS, fetch: down.send }).tracesBefore(query)).resolves.toMatchObject({ ok: false });
    await expect(createLiveTraceLog({ ...KEYS, fetch: odd.send }).tracesBefore(query)).resolves.toMatchObject({ ok: false });
  });
});

describe('deleting traces', () => {
  it('sends the ids to the trace-delete endpoint, a hundred at a time', async () => {
    const { sent, send } = recordingFetch(() => json({ message: 'Traces deleted successfully' }));
    const ids = Array.from({ length: 150 }, (_, n) => `t${n}`);
    const outcome = await createLiveTraceLog({ ...KEYS, fetch: send }).deleteTraces(ids);

    expect(outcome).toEqual({ ok: true });
    expect(sent).toHaveLength(2);
    expect(sent[0]?.url).toBe('https://langfuse.test/api/public/traces');
    expect(sent[0]?.init.method).toBe('DELETE');
    expect((sent[0]?.body?.traceIds as string[]).length).toBe(100);
    expect(sent[1]?.body?.traceIds).toEqual(ids.slice(100));
  });

  it('calls nothing for no ids', async () => {
    const { sent, send } = recordingFetch(() => json({}));

    await expect(createLiveTraceLog({ ...KEYS, fetch: send }).deleteTraces([])).resolves.toEqual({ ok: true });
    expect(sent).toHaveLength(0);
  });

  it('is a failure when Langfuse answers an error', async () => {
    const { send } = recordingFetch(() => json({}, 500));

    await expect(createLiveTraceLog({ ...KEYS, fetch: send }).deleteTraces(['t1'])).resolves.toEqual({
      ok: false,
      message: 'Langfuse answered 500.',
    });
  });
});

describe('the shared Langfuse request', () => {
  it('reads an empty answer as no body', async () => {
    const send = async (): Promise<Response> => new Response(null, { status: 204 });

    await expect(createLangfuseRequest({ ...KEYS, fetch: send })('DELETE', '/api/public/traces/t1')).resolves.toEqual({
      ok: true,
      status: 204,
      body: null,
    });
  });
});

describe('which trace log runs', () => {
  const LIVE = {
    INTENT_ENGINE: 'live',
    LANGFUSE_BASE_URL: 'https://langfuse.test/',
    LANGFUSE_PUBLIC_KEY: 'pk-test',
    LANGFUSE_SECRET_KEY: 'sk-test',
  };

  it('is Langfuse with the live engine and all three settings', () => {
    expect(langfuseKeys(LIVE)).toEqual(KEYS);
    expect(createIntegrations({ env: LIVE }).traceLog.name).toBe('langfuse');
  });

  it('is Langfuse with the fake engine too, when all three settings are there', () => {
    expect(langfuseKeys({ ...LIVE, INTENT_ENGINE: 'fake' })).toEqual(KEYS);
    expect(langfuseKeys({ ...LIVE, INTENT_ENGINE: undefined })).toEqual(KEYS);
    expect(createIntegrations({ env: { ...LIVE, INTENT_ENGINE: 'fake' } }).traceLog.name).toBe('langfuse');
  });

  it.each(['LANGFUSE_BASE_URL', 'LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY'])('is the fake when %s is missing', (name) => {
    expect(langfuseKeys({ ...LIVE, [name]: '' })).toBeNull();
    expect(langfuseKeys({ ...LIVE, [name]: undefined })).toBeNull();
  });

  it('is the fake in a test run', () => {
    expect(createIntegrations().traceLog.name).toBe('fake-trace-log');
  });
});
