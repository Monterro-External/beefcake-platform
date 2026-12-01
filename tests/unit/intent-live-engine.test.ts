/**
 * The live intent engine (ADR-0010, BCPLA-94): the clients for TypeSafe's Jev
 * and Grunden's model, the breaker around the decision model, and what selects
 * live over the fake.
 *
 * Nothing here reaches a vendor: every client gets an injected `fetch` that
 * answers in the vendor's recorded shape, and the keys are made-up strings.
 */

import { describe, expect, it } from 'vitest';
import type { DecisionQuestions } from '@/domain/intents';
import { CLOSED_BREAKER } from '@/domain/intent-limits';
import {
  type IntentEngine,
  type IntentEngineCall,
  GRUNDEN_MODEL,
  JEV_MODEL,
  createIntegrations,
  createLiveIntentEngine,
  liveIntentKeys,
  withBreaker,
} from '@/integrations';

const KEYS = { typesafeKey: 'ts-test-key', grundenKey: 'gr-test-key' };

const QUESTIONS: DecisionQuestions = {
  intent: {
    type: 'choice',
    instructions: 'Which task is the text asking for?',
    options: { 'Freeze a subscription': 'Pause a member.', 'Find a member': 'Look a member up.' },
  },
  on_topic: { type: 'yes_no', instructions: 'Is this about running a gym?' },
};

/** Jev's answer shape, as the proof of concept recorded it. */
const JEV_BODY = {
  model: 'jev-1.14.0',
  answers: {
    intent: {
      type: 'choice',
      choice: 'Freeze a subscription',
      confidence: 0.91,
      probabilities: { 'Freeze a subscription': 0.91, 'Find a member': 0.09 },
    },
    on_topic: { type: 'noul', noul: 0.97 },
  },
  usage: { input_tokens: 212 },
};

/** Grunden's answer shape: OpenAI-style chat completions. */
function grundenBody(content: string) {
  return {
    model: 'deepseek-v4.1-flash-1017',
    choices: [{ index: 0, message: { role: 'assistant', content } }],
    usage: { total_tokens: 87 },
  };
}

interface Sent {
  readonly url: string;
  readonly init: RequestInit;
  readonly body: Record<string, unknown>;
}

/** A `fetch` that answers from `respond` and remembers what it was sent. */
function recordingFetch(respond: (sent: Sent) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const send = async (url: string, init: RequestInit): Promise<Response> => {
    const call = { url, init, body: JSON.parse(String(init.body)) as Record<string, unknown> };
    sent.push(call);
    return respond(call);
  };
  return { sent, send };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A `fetch` that never answers until its signal aborts, like a vendor that hangs. */
function hangingFetch(_url: string, init: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const signal = init.signal as AbortSignal;
    const fail = (): void => reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
    if (signal.aborted) fail();
    else signal.addEventListener('abort', fail, { once: true });
  });
}

describe('the decision model client (TypeSafe Jev)', () => {
  it('posts the text and every question to Jev with the pinned model and the key as bearer', async () => {
    const { sent, send } = recordingFetch(() => json(JEV_BODY));
    await createLiveIntentEngine({ ...KEYS, fetch: send }).decide({ text: 'freeze sara', questions: QUESTIONS });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('https://api.typesafe.ai/v1/systemone');
    expect(sent[0]?.init.method).toBe('POST');
    expect(new Headers(sent[0]?.init.headers).get('authorization')).toBe('Bearer ts-test-key');
    expect(sent[0]?.body).toEqual({
      model: 'jev-1.14.0',
      state: 'freeze sara',
      questions: {
        intent: {
          type: 'choice',
          instructions: 'Which task is the text asking for?',
          criteria: { 'Freeze a subscription': 'Pause a member.', 'Find a member': 'Look a member up.' },
        },
        on_topic: { type: 'noul', instructions: 'Is this about running a gym?' },
      },
    });
  });

  it("reads Jev's probabilities into the engine's answers", async () => {
    const { send } = recordingFetch(() => json(JEV_BODY));
    const outcome = await createLiveIntentEngine({ ...KEYS, fetch: send }).decide({ text: 'freeze sara', questions: QUESTIONS });

    expect(outcome).toEqual({
      ok: true,
      answers: {
        intent: { type: 'choice', probabilities: { 'Freeze a subscription': 0.91, 'Find a member': 0.09 } },
        on_topic: { type: 'yes_no', probability: 0.97 },
      },
      tokens: 212,
    });
  });

  it('leaves out an answer that is not the shape that was asked for', async () => {
    const { send } = recordingFetch(() =>
      json({ answers: { intent: { type: 'noul', noul: 0.4 }, on_topic: { type: 'noul', noul: 'yes' } } }),
    );
    const outcome = await createLiveIntentEngine({ ...KEYS, fetch: send }).decide({ text: 'freeze', questions: QUESTIONS });
    expect(outcome).toMatchObject({ ok: true, answers: {} });
  });

  it('is unavailable, with the status, on a 429 from Jev', async () => {
    const { send } = recordingFetch(() => json({ detail: 'Rate limit exceeded' }, 429));
    const outcome = await createLiveIntentEngine({ ...KEYS, fetch: send }).decide({ text: 'freeze', questions: QUESTIONS });
    expect(outcome).toMatchObject({ ok: false, reason: 'unavailable', status: 429 });
  });

  it('is unavailable when Jev cannot be reached', async () => {
    const send = (): Promise<Response> => Promise.reject(new TypeError('fetch failed'));
    const outcome = await createLiveIntentEngine({ ...KEYS, fetch: send }).decide({ text: 'freeze', questions: QUESTIONS });
    expect(outcome).toMatchObject({ ok: false, reason: 'unavailable' });
  });

  it('is unavailable when Jev answers in a shape nobody reads', async () => {
    const { send } = recordingFetch(() => new Response('<html>bad gateway</html>', { status: 200 }));
    const outcome = await createLiveIntentEngine({ ...KEYS, fetch: send }).decide({ text: 'freeze', questions: QUESTIONS });
    expect(outcome).toMatchObject({ ok: false, reason: 'unavailable' });
  });

  it('is unavailable when Jev does not answer in time', async () => {
    const engine = createLiveIntentEngine({ ...KEYS, fetch: hangingFetch, timeoutMs: 20 });
    const outcome = await engine.decide({ text: 'freeze', questions: QUESTIONS });
    expect(outcome).toMatchObject({ ok: false, reason: 'unavailable' });
  });

  it('is aborted, not unavailable, when the request it serves was replaced', async () => {
    const replaced = new AbortController();
    const pending = createLiveIntentEngine({ ...KEYS, fetch: hangingFetch }).decide({ text: 'freeze', questions: QUESTIONS }, replaced.signal);
    replaced.abort();
    expect(await pending).toMatchObject({ ok: false, reason: 'aborted' });
  });

  it('never puts a key in what it reports', async () => {
    const { send } = recordingFetch(() => json({ detail: 'Invalid token ts-test-key' }, 401));
    const outcome = await createLiveIntentEngine({ ...KEYS, fetch: send }).decide({ text: 'freeze', questions: QUESTIONS });
    expect(JSON.stringify(outcome)).not.toContain('ts-test-key');
  });
});

describe('the generative model client (Grunden)', () => {
  const DETAILS = { name: "the new member's full name", email: 'an email address' };
  const TEXT = 'register new member Erik Holm erik.holm@example.se';

  it('posts one chat completion to Grunden with the pinned model, temperature 0 and the key as bearer', async () => {
    const { sent, send } = recordingFetch(() => json(grundenBody('{"name": "Erik Holm", "email": "erik.holm@example.se"}')));
    await createLiveIntentEngine({ ...KEYS, fetch: send }).read({ text: TEXT, details: DETAILS });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('https://api.grunden.ai/v1/chat/completions');
    expect(new Headers(sent[0]?.init.headers).get('authorization')).toBe('Bearer gr-test-key');
    expect(sent[0]?.body).toMatchObject({ model: 'deepseek-v4.1-flash-1017', temperature: 0 });
    const messages = sent[0]?.body.messages as { role: string; content: string }[];
    expect(messages.map((m) => m.role)).toEqual(['system', 'user']);
    // The text goes alone as the user message; the details asked for are named in the instructions.
    expect(messages[1]?.content).toBe(TEXT);
    expect(messages[0]?.content).toContain('"name": the new member\'s full name');
    expect(messages[0]?.content).toContain('"email": an email address');
  });

  it('reads the values out of the reply, null for what the text does not state', async () => {
    const { send } = recordingFetch(() => json(grundenBody('```json\n{"name": "Erik Holm", "email": null, "phone": "070"}\n```')));
    const outcome = await createLiveIntentEngine({ ...KEYS, fetch: send }).read({ text: TEXT, details: DETAILS });
    // Only the details that were asked for come back.
    expect(outcome).toEqual({ ok: true, values: { name: 'Erik Holm', email: null }, tokens: 87 });
  });

  it('is unavailable, with the status, on a 429 from Grunden', async () => {
    const { send } = recordingFetch(() => json({ error: { code: 'rate_limited', message: 'Slow down' } }, 429));
    const outcome = await createLiveIntentEngine({ ...KEYS, fetch: send }).read({ text: TEXT, details: DETAILS });
    expect(outcome).toMatchObject({ ok: false, reason: 'unavailable', status: 429 });
  });

  it('is unavailable when the reply holds no JSON object', async () => {
    const { send } = recordingFetch(() => json(grundenBody('I could not find any details.')));
    const outcome = await createLiveIntentEngine({ ...KEYS, fetch: send }).read({ text: TEXT, details: DETAILS });
    expect(outcome).toMatchObject({ ok: false, reason: 'unavailable' });
  });

  it('is unavailable when the braces in the reply hold no valid JSON', async () => {
    const { send } = recordingFetch(() => json(grundenBody('{name: Erik Holm, email: }')));
    const outcome = await createLiveIntentEngine({ ...KEYS, fetch: send }).read({ text: TEXT, details: DETAILS });
    expect(outcome).toMatchObject({ ok: false, reason: 'unavailable' });
  });
});

describe('pinned model versions', () => {
  it('are constants in code, and the engine says which it runs', () => {
    expect(JEV_MODEL).toBe('jev-1.14.0');
    expect(GRUNDEN_MODEL).toBe('deepseek-v4.1-flash-1017');
    expect(createLiveIntentEngine(KEYS).versions).toEqual({ decide: 'jev-1.14.0', read: 'deepseek-v4.1-flash-1017' });
  });

  it('cannot be overridden from the environment', async () => {
    process.env.JEV_MODEL = 'jev-latest';
    process.env.GRUNDEN_MODEL = 'something-else';
    try {
      const { sent, send } = recordingFetch((call) =>
        json(call.url.includes('typesafe') ? JEV_BODY : grundenBody('{}')),
      );
      const engine = createLiveIntentEngine({ ...KEYS, fetch: send });
      await engine.decide({ text: 'freeze', questions: QUESTIONS });
      await engine.read({ text: 'freeze', details: { name: 'a name' } });
      expect(sent.map((call) => call.body.model)).toEqual(['jev-1.14.0', 'deepseek-v4.1-flash-1017']);
    } finally {
      delete process.env.JEV_MODEL;
      delete process.env.GRUNDEN_MODEL;
    }
  });
});

describe('the breaker around the decision model', () => {
  /** An engine whose decision model fails with `status` while `down` is true, and counts its calls. */
  function vendor(status = 503) {
    const state = { down: true, decides: 0, reads: 0, readsDown: false };
    const { send } = recordingFetch((call) => {
      const jev = call.url.includes('typesafe');
      if (jev) state.decides += 1;
      else state.reads += 1;
      if (jev) return state.down ? json({ detail: 'down' }, status) : json(JEV_BODY);
      return state.readsDown ? json({ error: { message: 'Slow down' } }, 429) : json(grundenBody('{"name": "Erik Holm"}'));
    });
    return { state, engine: createLiveIntentEngine({ ...KEYS, fetch: send }) };
  }

  function guarded(engine: IntentEngine) {
    const clock = { now: new Date('2026-08-26T08:00:00.000Z') };
    const breaker = { state: CLOSED_BREAKER };
    return {
      clock,
      engine: withBreaker(engine, breaker, () => clock.now),
      advance(seconds: number): void {
        clock.now = new Date(clock.now.getTime() + seconds * 1000);
      },
    };
  }

  const ASK = { text: 'freeze sara', questions: QUESTIONS };

  it('opens after 3 failures in a row and then answers unavailable without calling the vendor', async () => {
    const { state, engine } = vendor();
    const { engine: breaker } = guarded(engine);
    for (let i = 0; i < 3; i += 1) await breaker.decide(ASK);
    expect(state.decides).toBe(3);

    const outcome = await breaker.decide(ASK);
    expect(outcome).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(state.decides).toBe(3);
  });

  it('closes after 60 seconds and calls the vendor again', async () => {
    const { state, engine } = vendor();
    const { engine: breaker, advance } = guarded(engine);
    for (let i = 0; i < 3; i += 1) await breaker.decide(ASK);

    advance(59);
    await breaker.decide(ASK);
    expect(state.decides).toBe(3);

    advance(1);
    state.down = false;
    expect(await breaker.decide(ASK)).toMatchObject({ ok: true });
    expect(state.decides).toBe(4);
  });

  it('counts a 429 from Jev as a failure', async () => {
    const { state, engine } = vendor(429);
    const { engine: breaker } = guarded(engine);
    for (let i = 0; i < 5; i += 1) await breaker.decide(ASK);
    expect(state.decides).toBe(3);
  });

  it('counts a timeout as a failure', async () => {
    let calls = 0;
    const hanging = (url: string, init: RequestInit): Promise<Response> => {
      calls += 1;
      return hangingFetch(url, init);
    };
    const { engine: breaker } = guarded(createLiveIntentEngine({ ...KEYS, fetch: hanging, timeoutMs: 10 }));
    for (let i = 0; i < 5; i += 1) await breaker.decide(ASK);
    expect(calls).toBe(3);
  });

  it('does not count an ask the client aborted', async () => {
    const { engine: breaker } = guarded(createLiveIntentEngine({ ...KEYS, fetch: hangingFetch }));
    for (let i = 0; i < 5; i += 1) {
      const replaced = new AbortController();
      const pending = breaker.decide(ASK, replaced.signal);
      replaced.abort();
      expect(await pending).toMatchObject({ reason: 'aborted' });
    }
  });

  it('starts counting again after an answer', async () => {
    const { state, engine } = vendor();
    const { engine: breaker } = guarded(engine);
    await breaker.decide(ASK);
    await breaker.decide(ASK);
    state.down = false;
    await breaker.decide(ASK);
    state.down = true;
    await breaker.decide(ASK);
    await breaker.decide(ASK);
    state.down = false;
    expect(await breaker.decide(ASK)).toMatchObject({ ok: true });
  });

  it('a 429 from Grunden only leaves typed details unread: it never opens the breaker', async () => {
    const { state, engine } = vendor();
    state.down = false;
    state.readsDown = true;
    const { engine: breaker } = guarded(engine);
    for (let i = 0; i < 5; i += 1) {
      expect(await breaker.read({ text: 'register erik holm', details: { name: 'a name' } })).toMatchObject({
        ok: false,
        reason: 'unavailable',
        status: 429,
      });
    }
    expect(state.reads).toBe(5);
    expect(await breaker.decide(ASK)).toMatchObject({ ok: true });
  });

  it('still asks Grunden while open for Jev', async () => {
    const { state, engine } = vendor();
    const { engine: breaker } = guarded(engine);
    for (let i = 0; i < 3; i += 1) await breaker.decide(ASK);
    expect(await breaker.read({ text: 'register erik holm', details: { name: 'a name' } })).toMatchObject({ ok: true });
    expect(state.reads).toBe(1);
  });
});

describe('which engine createIntegrations() gives', () => {
  const LIVE = { INTENT_ENGINE: 'live', TYPESAFE_API_KEY: 'ts-test-key', GRUNDEN_API_KEY: 'gr-test-key' };

  it('is the fake by default', () => {
    expect(createIntegrations({ env: {} }).intent.name).toBe('fake-intent-engine');
  });

  it('is the live engine with INTENT_ENGINE=live and both keys', () => {
    expect(liveIntentKeys(LIVE)).toEqual(KEYS);
    expect(createIntegrations({ env: LIVE }).intent.name).toBe('live-intent-engine');
  });

  it.each([
    ['both keys but no INTENT_ENGINE', { ...LIVE, INTENT_ENGINE: undefined }],
    ['INTENT_ENGINE set to something else', { ...LIVE, INTENT_ENGINE: 'true' }],
    ['no TypeSafe key', { ...LIVE, TYPESAFE_API_KEY: undefined }],
    ['an empty Grunden key', { ...LIVE, GRUNDEN_API_KEY: '' }],
  ])('is the fake with %s', (_case, env) => {
    expect(liveIntentKeys(env)).toBeNull();
    expect(createIntegrations({ env }).intent.name).toBe('fake-intent-engine');
  });

  it('gives the live engine no script: scripting is for the fake alone', () => {
    const integrations = createIntegrations({ env: LIVE, intentScript: { unavailable: ['decide'] } });
    expect(integrations.intent.name).toBe('live-intent-engine');
    expect('calls' in integrations.intent).toBe(false);
  });

  it('the test run itself never selects the live engine', () => {
    expect(process.env.INTENT_ENGINE).not.toBe('live');
    expect(createIntegrations().intent.name).toBe('fake-intent-engine');
  });
});

describe('the call observer', () => {
  it('reports each call of either model after it finished, with the version that answered', async () => {
    const seen: IntentEngineCall[] = [];
    const integrations = createIntegrations({ env: {}, onIntentCall: (call) => seen.push(call) });
    await integrations.intent.decide({ text: 'freeze sara', questions: QUESTIONS });
    await integrations.intent.read({ text: 'freeze sara', details: { name: 'a name' } });

    expect(seen.map(({ model, engine, version, text, ok }) => ({ model, engine, version, text, ok }))).toEqual([
      { model: 'decide', engine: 'fake-intent-engine', version: 'fake', text: 'freeze sara', ok: true },
      { model: 'read', engine: 'fake-intent-engine', version: 'fake', text: 'freeze sara', ok: true },
    ]);
    expect(seen.every((call) => call.elapsedMs >= 0)).toBe(true);
  });

  it('reports an outage with its reason, and an observer that throws changes nothing', async () => {
    const seen: IntentEngineCall[] = [];
    const integrations = createIntegrations({
      env: {},
      intentScript: { unavailable: ['decide'] },
      onIntentCall: (call) => {
        seen.push(call);
        throw new Error('logging is down');
      },
    });
    const outcome = await integrations.intent.decide({ text: 'freeze sara', questions: QUESTIONS });
    expect(outcome).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(seen).toMatchObject([{ model: 'decide', ok: false, reason: 'unavailable' }]);
  });
});
