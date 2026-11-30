/**
 * The second half of the intent box proof of concept: the typed details
 * (BCPRO-159).
 *
 * A generative model reads a name, an email, a phone number and a date out of
 * the text; Jev then judges each value it read. Its own route, called alongside
 * `classify`, because the ticket decides that Jev answers first and the
 * generative model fills in after: the page must not wait for the slow one.
 */

import { NextResponse, after } from 'next/server';
import { buildExtractionMessages, buildVerifyQuestions, parseExtraction, readTyped } from '@/domain/intents';
import { askExtractor, extractorConfig } from '@/integrations/intent/extractor';
import { askJev, jevConfig } from '@/integrations/intent/jev';
import { type LoggedStep, langfuseConfig, logToLangfuse } from '@/integrations/intent/langfuse';
import { readSessionId } from '../session-id';
import { activeTenant, can, getSession } from '@/lib/session';

const MAX_TEXT = 200;
const NO_STORE = { 'cache-control': 'no-store' };

export async function POST(request: Request): Promise<NextResponse> {
  if (process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const session = await getSession();
  if (activeTenant(session) === null) {
    return NextResponse.json({ error: 'No tenant selected' }, { status: 400 });
  }
  if (!can(session, 'members.read')) {
    return NextResponse.json({ error: 'Not allowed to use the intent box' }, { status: 403 });
  }

  const extractor = extractorConfig();
  if (extractor === null) {
    return NextResponse.json(
      { error: 'No key for the generative model', hint: 'Set GRUNDEN_API_KEY and restart the dev server.' },
      { status: 503 },
    );
  }
  const jev = jevConfig();
  if (jev === null) {
    return NextResponse.json(
      { error: 'No TypeSafe key', hint: 'Set TYPESAFE_API_KEY and restart the dev server.' },
      { status: 503 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const text =
    typeof body === 'object' && body !== null && 'text' in body && typeof body.text === 'string'
      ? body.text.trim()
      : '';
  if (text === '' || text.length > MAX_TEXT) {
    return NextResponse.json(
      { error: 'Nothing to read', hint: `Send 1 to ${MAX_TEXT} characters of text.` },
      { status: 400 },
    );
  }

  const messages = buildExtractionMessages(text);
  const startedAtMs = Date.now();
  const steps: LoggedStep[] = [];
  const langfuse = langfuseConfig();
  /** Log what happened, after the response, whichever way the request ends. */
  const log = (output: unknown): void => {
    if (langfuse === null) return;
    const elapsedMs = Date.now() - startedAtMs;
    after(() =>
      logToLangfuse(langfuse, {
        name: 'intent.extract',
        sessionId: readSessionId(body),
        startedAtMs,
        elapsedMs,
        input: text,
        output,
        tags: ['intent', 'extract'],
        steps,
      }),
    );
  };

  const extracted = await askExtractor(extractor, messages);
  const parsed = extracted.ok ? parseExtraction(extracted.reply) : null;
  steps.push({
    name: 'extractor.read',
    type: 'generation',
    startedAtMs,
    elapsedMs: extracted.elapsedMs,
    model: extracted.ok ? extracted.model : extractor.model,
    input: messages,
    output: extracted.ok ? extracted.reply : { error: extracted.message },
    totalTokens: extracted.ok ? extracted.totalTokens : null,
    error: extracted.ok ? (parsed?.ok === false ? parsed.reason : undefined) : extracted.message,
  });
  if (!extracted.ok) {
    log({ error: extracted.message });
    return NextResponse.json(
      { error: extracted.message, hint: extracted.status === null ? undefined : `The model answered ${extracted.status}.` },
      { status: 502, headers: NO_STORE },
    );
  }
  if (parsed?.ok !== true) {
    log({ error: parsed?.reason });
    return NextResponse.json(
      { error: parsed?.reason ?? 'No values.', hint: extracted.reply.slice(0, 200) },
      { status: 502, headers: NO_STORE },
    );
  }

  const questions = buildVerifyQuestions(parsed.values);
  const verifyStartedAtMs = Date.now();
  const verified = questions === null ? null : await askJev(jev, { state: text, questions });
  if (verified !== null) {
    steps.push({
      name: 'jev.verify',
      type: 'generation',
      startedAtMs: verifyStartedAtMs,
      elapsedMs: verified.elapsedMs,
      model: verified.ok ? verified.model : jev.model,
      input: { state: text, questions },
      output: verified.ok ? verified.answers : { error: verified.message },
      inputTokens: verified.ok ? verified.inputTokens : null,
      error: verified.ok ? undefined : verified.message,
    });
  }
  if (verified !== null && !verified.ok) {
    log({ error: verified.message });
    return NextResponse.json({ error: verified.message, hint: 'Jev could not judge the values.' }, { status: 502, headers: NO_STORE });
  }

  const typed = readTyped(text, parsed.values, verified?.answers ?? {});
  log(typed.filter((detail) => detail.value !== null).map((detail) => ({ field: detail.label, value: detail.value, state: detail.state, probability: detail.probability })));

  return NextResponse.json(
    {
      text,
      typed,
      model: extracted.model,
      extractMs: extracted.elapsedMs,
      verifyMs: verified?.elapsedMs ?? null,
      totalTokens: extracted.totalTokens,
      reply: extracted.reply,
    },
    { headers: NO_STORE },
  );
}
