/**
 * Whether asks are logged to Langfuse (ADR-0010).
 *
 * Only together with the live intent engine: `INTENT_ENGINE=live` and all
 * three Langfuse settings. Anything less is the in-memory fake, so a test run,
 * CI and `npm run dev` log nowhere. Read from the environment here and nowhere
 * else; the AppHost and the deployment give the keys as secret parameters.
 */

import type { IntentEnv } from '../intent/select';

export interface LangfuseKeys {
  /** Where the Langfuse project lives, without a trailing slash: `https://langfuse.example.com`. */
  readonly baseUrl: string;
  readonly publicKey: string;
  readonly secretKey: string;
}

/** The Langfuse settings when the environment asks for the live engine and has all three, else null: the fake. */
export function langfuseKeys(env: IntentEnv): LangfuseKeys | null {
  if (env.INTENT_ENGINE !== 'live') return null;
  const baseUrl = (env.LANGFUSE_BASE_URL ?? '').replace(/\/+$/, '');
  const publicKey = env.LANGFUSE_PUBLIC_KEY ?? '';
  const secretKey = env.LANGFUSE_SECRET_KEY ?? '';
  return baseUrl === '' || publicKey === '' || secretKey === '' ? null : { baseUrl, publicKey, secretKey };
}
