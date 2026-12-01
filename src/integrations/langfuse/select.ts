/**
 * Whether asks are logged to Langfuse (ADR-0010).
 *
 * Whenever all three Langfuse settings are set, with the fake intent engine
 * as well as the live one. Anything less is the in-memory fake, so a test run,
 * CI and `npm run dev` log nowhere. Read from the environment here and nowhere
 * else; the AppHost points them at its local Langfuse, a deployment gives them
 * from its secret store.
 */

import type { IntentEnv } from '../intent/select';

export interface LangfuseKeys {
  /** Where the Langfuse project lives, without a trailing slash: `https://langfuse.example.com`. */
  readonly baseUrl: string;
  readonly publicKey: string;
  readonly secretKey: string;
}

/** The Langfuse settings when the environment has all three, else null: the fake. */
export function langfuseKeys(env: IntentEnv): LangfuseKeys | null {
  const baseUrl = (env.LANGFUSE_BASE_URL ?? '').replace(/\/+$/, '');
  const publicKey = env.LANGFUSE_PUBLIC_KEY ?? '';
  const secretKey = env.LANGFUSE_SECRET_KEY ?? '';
  return baseUrl === '' || publicKey === '' || secretKey === '' ? null : { baseUrl, publicKey, secretKey };
}
