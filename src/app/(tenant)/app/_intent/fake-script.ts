/**
 * How a test or a developer scripts the fake intent engine against a running
 * server: a cookie on `/app` holding a `FakeIntentScript` as JSON (scripted
 * answers per text, a model made unavailable or slow). The ask route hands it
 * to `createIntegrations()`, which gives it to the fake.
 *
 * It cannot be reached in production: the cookie is not read at all in a
 * production build, and only the fake engine takes a script.
 */

import { type FakeIntentScript, parseFakeIntentScript } from '@/integrations';

export const FAKE_SCRIPT_COOKIE = 'beefcake_dev_intent_fake';

export function fakeScriptFrom(cookie: string | undefined): FakeIntentScript | undefined {
  if (process.env.NODE_ENV === 'production' || cookie === undefined) return undefined;
  return parseFakeIntentScript(cookie) ?? parseFakeIntentScript(decoded(cookie));
}

function decoded(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}
