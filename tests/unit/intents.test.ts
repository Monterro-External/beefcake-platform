import { describe, expect, it } from 'vitest';
import {
  type IntentAnswer,
  INTENT_THRESHOLDS,
  POC_INTENTS,
  QUESTION_INTENT,
  QUESTION_OURS,
  QUESTION_PERSONAL_DATA,
  buildQuestions,
  fieldQuestionName,
  fieldState,
  mentionedQuestionName,
  buildExtractionMessages,
  buildVerifyQuestions,
  parseExtraction,
  readAnswers,
  readTyped,
  typedQuestionName,
} from '@/domain/intents';
import { askJev, jevConfig, parseAnswer } from '@/integrations/intent/jev';
import { askExtractor, extractorConfig } from '@/integrations/intent/extractor';
import { buildOtlp, langfuseConfig, logToLangfuse } from '@/integrations/intent/langfuse';

function choice(probabilities: Record<string, number>): IntentAnswer {
  const [top] = Object.entries(probabilities).sort((a, b) => b[1] - a[1]);
  return { type: 'choice', choice: top?.[0] ?? '', confidence: top?.[1] ?? 0, probabilities };
}

function noul(probability: number): IntentAnswer {
  return { type: 'noul', noul: probability };
}

/** Jev's answers to "freeze anna 2 months", with overrides per test. */
function answers(over: Record<string, IntentAnswer> = {}): Record<string, IntentAnswer> {
  return {
    [QUESTION_INTENT]: choice({ freeze: 0.7, 'end-freeze': 0.1, cancel: 0.08, find: 0.06, register: 0.02, dunning: 0.02, export: 0.01, setting: 0.01 }),
    [QUESTION_OURS]: noul(0.97),
    [QUESTION_PERSONAL_DATA]: noul(0.9),
    [fieldQuestionName('freeze', 'length')]: choice({ '1 month': 0.03, '2 months': 0.95, '3 months': 0.02 }),
    [mentionedQuestionName('freeze', 'length')]: noul(0.98),
    [fieldQuestionName('freeze', 'reason')]: choice({ Injury: 0.4, Illness: 0.3, Travel: 0.1, 'Parental leave': 0.1, Other: 0.1 }),
    [mentionedQuestionName('freeze', 'reason')]: noul(0.04),
    ...over,
  };
}

describe('the questions generated from intent descriptions', () => {
  const questions = buildQuestions(POC_INTENTS);

  it('ask for the intent as one choice over every described intent', () => {
    const intent = questions[QUESTION_INTENT];
    expect(intent?.type).toBe('choice');
    expect(Object.keys(intent?.type === 'choice' ? intent.criteria : {})).toEqual(POC_INTENTS.map((each) => each.id));
  });

  it('ask whether it is ours at all as its own yes/no, not as an intent option', () => {
    expect(questions[QUESTION_OURS]?.type).toBe('noul');
    expect(POC_INTENTS.map((each) => each.id)).not.toContain('none');
  });

  it('ask one choice and one "mentioned" yes/no per fixed-choice field', () => {
    const fields = POC_INTENTS.flatMap((intent) => intent.fields.map((field) => [intent.id, field.id] as const));
    for (const [intentId, fieldId] of fields) {
      expect(questions[fieldQuestionName(intentId, fieldId)]?.type).toBe('choice');
      expect(questions[mentionedQuestionName(intentId, fieldId)]?.type).toBe('noul');
    }
    expect(Object.keys(questions)).toHaveLength(3 + fields.length * 2);
  });

  it('cannot be built from no intents', () => {
    expect(() => buildQuestions([])).toThrow(RangeError);
  });
});

describe('a field state', () => {
  it('is a skeleton when the text does not mention the field, however sure the choice', () => {
    expect(fieldState(0.04, [{ value: 'Injury', probability: 0.99 }])).toBe('skeleton');
  });

  it('is filled at the filled threshold', () => {
    expect(fieldState(0.9, [{ value: '2 months', probability: INTENT_THRESHOLDS.filled }])).toBe('filled');
  });

  it('is suggested between the suggested and filled thresholds', () => {
    expect(fieldState(0.9, [{ value: 'Injury', probability: 0.6 }])).toBe('suggested');
  });

  it('is candidates when mentioned but no option reaches the suggested threshold', () => {
    expect(fieldState(0.9, [{ value: 'Injury', probability: 0.45 }, { value: 'Illness', probability: 0.4 }])).toBe('candidates');
  });
});

describe('a reading of the answers', () => {
  it('ranks the most probable intent first', () => {
    const read = readAnswers(POC_INTENTS, answers());
    expect(read.ok && read.reading.intents.map((intent) => intent.id).slice(0, 3)).toEqual(['freeze', 'end-freeze', 'cancel']);
  });

  it('gives an area the sum of its intents, so Members can lead before one intent does', () => {
    const split = answers({
      [QUESTION_INTENT]: choice({ freeze: 0.3, 'end-freeze': 0.25, cancel: 0.2, find: 0.1, register: 0.05, dunning: 0.05, export: 0.03, setting: 0.02 }),
    });
    const read = readAnswers(POC_INTENTS, split);
    expect(read.ok && read.reading.areas[0]?.value).toBe('Members');
    expect(read.ok && read.reading.areas[0]?.probability).toBeCloseTo(0.9);
    expect(read.ok && read.reading.intents.some((intent) => intent.shown)).toBe(false);
  });

  it('shows no card when the text is not ours, however the intent choice splits', () => {
    const read = readAnswers(POC_INTENTS, answers({ [QUESTION_OURS]: noul(0.05) }));
    expect(read.ok && read.reading.intents.some((intent) => intent.shown)).toBe(false);
  });

  it('reads the fields of the first intent with their states', () => {
    const read = readAnswers(POC_INTENTS, answers());
    expect(read.ok && read.reading.fields.map((field) => [field.label, field.state])).toEqual([
      ['Length', 'filled'],
      ['Reason', 'skeleton'],
    ]);
  });

  it('is refused when an answer it needs is missing', () => {
    const { [QUESTION_OURS]: _dropped, ...rest } = answers();
    expect(readAnswers(POC_INTENTS, rest).ok).toBe(false);
  });
});

describe('the Jev client', () => {
  const config = { apiKey: 'test-key', model: 'jev-1.14.0' };
  const request = { state: 'freeze anna', questions: buildQuestions(POC_INTENTS) };

  it('has no configuration without a key', () => {
    expect(jevConfig({})).toBeNull();
    expect(jevConfig({ TYPESAFE_API_KEY: 'k' })).toEqual({ apiKey: 'k', model: 'jev-1.14.0' });
  });

  it('sends every question in one request and reads the answers back', async () => {
    let sent: { url: string; body: unknown; authorization: string | null } | null = null;
    const result = await askJev(config, request, {
      fetch: (url, init) => {
        sent = { url, body: JSON.parse(String(init.body)), authorization: new Headers(init.headers).get('authorization') };
        return Promise.resolve(Response.json({ model: 'jev-1.14.0', answers: answers(), usage: { input_tokens: 412 } }));
      },
    });
    expect(sent).toMatchObject({ url: 'https://api.typesafe.ai/v1/systemone', authorization: 'Bearer test-key', body: { model: 'jev-1.14.0', state: 'freeze anna' } });
    expect(result).toMatchObject({ ok: true, model: 'jev-1.14.0', inputTokens: 412 });
    expect(result.ok && readAnswers(POC_INTENTS, result.answers).ok).toBe(true);
  });

  it('reports a refusal from Jev with its detail instead of throwing', async () => {
    const result = await askJev(config, request, {
      fetch: () => Promise.resolve(Response.json({ detail: 'Rate limit exceeded' }, { status: 429 })),
    });
    expect(result).toMatchObject({ ok: false, status: 429, message: 'Rate limit exceeded' });
  });

  it('reports an unreachable Jev instead of throwing', async () => {
    const result = await askJev(config, request, { fetch: () => Promise.reject(new TypeError('fetch failed')) });
    expect(result).toMatchObject({ ok: false, status: null, message: 'Jev could not be reached.' });
  });

  it('drops an answer with a probability outside 0 to 1', () => {
    expect(parseAnswer({ type: 'noul', noul: 1.4 })).toBeNull();
    expect(parseAnswer({ type: 'choice', choice: 'a', probabilities: { a: 'high' } })).toBeNull();
  });
});

describe('typed details read out of the text', () => {
  const text = 'registrera ny medlem Erik Holm erik@holm.se';

  it('are asked for as one JSON object that copies and never guesses', () => {
    const [system, user] = buildExtractionMessages(text);
    expect(system?.content).toContain('"email": an email address');
    expect(system?.content).toContain('Never guess');
    expect(user).toEqual({ role: 'user', content: text });
  });

  it('are parsed from a reply with a code fence around the object', () => {
    const parsed = parseExtraction('```json\n{"name": "Erik Holm", "email": "erik@holm.se", "phone": null, "date": ""}\n```');
    expect(parsed).toEqual({ ok: true, values: { name: 'Erik Holm', email: 'erik@holm.se', phone: null, date: null } });
  });

  it('are refused when the reply holds no JSON', () => {
    expect(parseExtraction('I could not find anything.').ok).toBe(false);
  });

  it('get one yes/no question per value that was read out, and none when nothing was', () => {
    const questions = buildVerifyQuestions({ name: 'Erik Holm', email: null, phone: null, date: null });
    expect(Object.keys(questions ?? {})).toEqual([typedQuestionName('name')]);
    expect(questions?.[typedQuestionName('name')]?.instructions).toContain('"Erik Holm"');
    expect(buildVerifyQuestions({ name: null, email: null, phone: null, date: null })).toBeNull();
  });

  it('are filled only when Jev agrees and the value is in the text as typed', () => {
    const typed = readTyped(text, { name: 'Erik Holm', email: 'erik@holm.com', phone: null, date: null }, {
      [typedQuestionName('name')]: noul(0.97),
      [typedQuestionName('email')]: noul(0.95),
    });
    expect(typed.map((detail) => [detail.label, detail.inText, detail.state])).toEqual([
      ['Name', true, 'filled'],
      ['Email', false, 'suggested'],
      ['Phone', false, 'skeleton'],
      ['Date', false, 'skeleton'],
    ]);
  });
});

describe('the generative model client', () => {
  const config = { apiKey: 'test-key', baseUrl: 'https://api.grunden.ai', model: 'deepseek-v4.1-flash-1017' };

  it('has no configuration without a key', () => {
    expect(extractorConfig({})).toBeNull();
    expect(extractorConfig({ GRUNDEN_API_KEY: 'k', GRUNDEN_BASE_URL: 'https://staging.grunden.ai/' })).toEqual({
      apiKey: 'k',
      baseUrl: 'https://staging.grunden.ai',
      model: 'deepseek-v4.1-flash-1017',
    });
  });

  it('posts the messages to chat completions and returns the reply', async () => {
    let url = '';
    const result = await askExtractor(config, buildExtractionMessages('anna'), {
      fetch: (input) => {
        url = input;
        return Promise.resolve(Response.json({ model: 'deepseek-v4.1-flash-1017', choices: [{ message: { role: 'assistant', content: '{"name":"anna"}' } }], usage: { total_tokens: 140 } }));
      },
    });
    expect(url).toBe('https://api.grunden.ai/v1/chat/completions');
    expect(result).toMatchObject({ ok: true, reply: '{"name":"anna"}', totalTokens: 140 });
  });

  it('reports a refusal with its code instead of throwing', async () => {
    const result = await askExtractor(config, buildExtractionMessages('anna'), {
      fetch: () => Promise.resolve(Response.json({ error: { code: 'unauthorized', message: 'Bad key', type: 'auth' } }, { status: 401 })),
    });
    expect(result).toMatchObject({ ok: false, status: 401, message: 'unauthorized: Bad key' });
  });
});

describe('the Langfuse log', () => {
  const config = { publicKey: 'pk-lf-test', secretKey: 'sk-lf-test', baseUrl: 'https://cloud.langfuse.com', environment: 'development' };
  const trace = {
    name: 'intent.classify',
    sessionId: 'session-1234',
    startedAtMs: 1_796_000_000_000,
    elapsedMs: 180,
    input: 'freeze anna',
    output: { intent: 'freeze' },
    steps: [{ name: 'jev.classify', type: 'generation' as const, startedAtMs: 1_796_000_000_000, elapsedMs: 160, model: 'jev-1.14.0', input: { state: 'freeze anna' }, output: {}, inputTokens: 2380 }],
  };
  let n = 0;
  const ids = (bytes: number) => String(++n).padStart(bytes * 2, '0');

  it('is off without both keys, and defaults to the EU cloud', () => {
    expect(langfuseConfig({ LANGFUSE_PUBLIC_KEY: 'pk' })).toBeNull();
    expect(langfuseConfig({ LANGFUSE_PUBLIC_KEY: 'pk', LANGFUSE_SECRET_KEY: 'sk' })?.baseUrl).toBe('https://cloud.langfuse.com');
  });

  it('is one root span and one child span per model call, sharing a trace id', () => {
    const body = buildOtlp(config, trace, ids) as { resourceSpans: { scopeSpans: { spans: { traceId: string; spanId: string; parentSpanId?: string; name: string; startTimeUnixNano: string; endTimeUnixNano: string; attributes: { key: string; value: { stringValue?: string } }[] }[] }[] }[] };
    const spans = body.resourceSpans[0]?.scopeSpans[0]?.spans ?? [];
    expect(spans.map((span) => span.name)).toEqual(['intent.classify', 'jev.classify']);
    expect(spans[1]?.traceId).toBe(spans[0]?.traceId);
    expect(spans[1]?.parentSpanId).toBe(spans[0]?.spanId);
    expect(spans[0]?.traceId).toHaveLength(32);
    expect(spans[0]?.startTimeUnixNano).toBe('1796000000000000000');
    expect(spans[1]?.endTimeUnixNano).toBe('1796000000160000000');
    const attribute = (key: string) => spans[1]?.attributes.find((each) => each.key === key)?.value.stringValue;
    expect(attribute('langfuse.observation.type')).toBe('generation');
    expect(attribute('langfuse.observation.model.name')).toBe('jev-1.14.0');
    expect(attribute('langfuse.observation.usage_details')).toBe('{"input":2380}');
    expect(attribute('langfuse.session.id')).toBe('session-1234');
  });

  it('is posted to the OTLP endpoint with basic auth', async () => {
    let seen: { url: string; authorization: string | null } | null = null;
    const result = await logToLangfuse(config, trace, {
      fetch: (url, init) => {
        seen = { url, authorization: new Headers(init.headers).get('authorization') };
        return Promise.resolve(new Response('{}', { status: 200 }));
      },
    });
    expect(result).toEqual({ ok: true });
    expect(seen).toEqual({ url: 'https://cloud.langfuse.com/api/public/otel/v1/traces', authorization: `Basic ${Buffer.from('pk-lf-test:sk-lf-test').toString('base64')}` });
  });

  it('never throws when Langfuse is down', async () => {
    const result = await logToLangfuse(config, trace, { fetch: () => Promise.reject(new TypeError('fetch failed')) });
    expect(result).toEqual({ ok: false, message: 'Langfuse could not be reached.' });
  });
});
