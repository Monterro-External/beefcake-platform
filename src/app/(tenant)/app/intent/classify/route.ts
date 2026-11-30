/**
 * The intent box proof of concept: one piece of typed text in, Jev's
 * probabilities out (BCPRO-159).
 *
 * A route handler rather than a server action, because it reads and writes
 * nothing: the page calls it on every pause in typing. Development only, and
 * only when a TypeSafe key is set, because the typed text leaves the building.
 */

import { NextResponse, after } from 'next/server';
import { POC_INTENTS, buildQuestions, readAnswers } from '@/domain/intents';
import { askJev, jevConfig } from '@/integrations/intent/jev';
import { langfuseConfig, logToLangfuse } from '@/integrations/intent/langfuse';
import { readSessionId } from '../session-id';
import { activeTenant, can, getSession } from '@/lib/session';

/** Long enough for a sentence, short enough that nobody pastes a member list. */
const MAX_TEXT = 200;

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

  const config = jevConfig();
  if (config === null) {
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
      { error: 'Nothing to classify', hint: `Send 1 to ${MAX_TEXT} characters of text.` },
      { status: 400 },
    );
  }

  const questions = buildQuestions(POC_INTENTS);
  const startedAtMs = Date.now();
  const result = await askJev(config, { state: text, questions });
  const read = result.ok ? readAnswers(POC_INTENTS, result.answers) : null;

  const langfuse = langfuseConfig();
  if (langfuse !== null) {
    const first = read?.ok === true ? read.reading.intents[0] : undefined;
    const error = result.ok ? (read?.ok === false ? read.reason : undefined) : result.message;
    // After the response: the log must never slow the box down.
    after(() =>
      logToLangfuse(langfuse, {
        name: 'intent.classify',
        sessionId: readSessionId(body),
        startedAtMs,
        elapsedMs: Date.now() - startedAtMs,
        input: text,
        output:
          read?.ok === true
            ? { intent: first?.id, probability: first?.probability, shown: first?.shown, ours: read.reading.ours, fields: read.reading.fields.map((field) => ({ field: field.label, state: field.state, value: field.options[0]?.value })) }
            : { error },
        tags: ['intent', 'jev'],
        steps: [
          {
            name: 'jev.classify',
            type: 'generation',
            startedAtMs,
            elapsedMs: result.elapsedMs,
            model: result.ok ? result.model : config.model,
            input: { state: text, questions },
            output: result.ok ? result.answers : { error: result.message },
            inputTokens: result.ok ? result.inputTokens : null,
            error,
          },
        ],
      }),
    );
  }

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, hint: result.status === null ? undefined : `Jev answered ${result.status}.` },
      { status: 502, headers: { 'cache-control': 'no-store' } },
    );
  }

  if (read?.ok !== true) {
    return NextResponse.json({ error: read?.reason ?? 'No reading.' }, { status: 502, headers: { 'cache-control': 'no-store' } });
  }

  return NextResponse.json(
    {
      text,
      reading: read.reading,
      model: result.model,
      elapsedMs: result.elapsedMs,
      inputTokens: result.inputTokens,
      questionCount: Object.keys(questions).length,
      answers: result.answers,
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}
