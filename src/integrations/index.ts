/**
 * The set of integrations a job or a server action runs against. Constructed in
 * one place so a test can hand in stricter fakes (a PSP that always fails, a
 * controller that is always down) without touching the code under test.
 */

import { createFakeSender } from './email/fake-sender';
import { withBreaker } from './intent/breaker';
import { type FakeIntentScript, createFakeIntentEngine } from './intent/fake-engine';
import { createLiveIntentEngine } from './intent/live-engine';
import { type IntentEnv, liveIntentKeys, observeIntentEngine } from './intent/select';
import { createFakeTraceLog } from './langfuse/fake-trace-log';
import { createLangfuseRequest, createLiveTraceLog } from './langfuse/live-trace-log';
import { createFakeReadingLangfuse } from './langfuse/fake-reading';
import { type ReadingLangfuse, createReadingLangfuse } from './langfuse/reading';
import { langfuseKeys } from './langfuse/select';
import { createFakePsp } from './payment/fake-psp';
import { accessProviders } from './access/registry';
import type {
  AccessProvider,
  AccessProviderName,
  EmailSender,
  IntentEngine,
  IntentEngineCall,
  PaymentProvider,
  TraceLog,
} from './types';

export interface Integrations {
  readonly payments: PaymentProvider;
  readonly access: Record<AccessProviderName, AccessProvider>;
  readonly email: EmailSender;
  readonly sms: EmailSender;
  /**
   * The intent engine behind the intent box: the deterministic fake, or the
   * live clients behind the breaker with `INTENT_ENGINE=live` and both keys (ADR-0010).
   */
  readonly intent: IntentEngine;
  /**
   * Where asks of the intent box are logged, masked, after the response: the
   * in-memory fake, or Langfuse whenever its three settings are set (ADR-0010).
   */
  readonly traceLog: TraceLog;
  /**
   * The weekly reading's client (BCPLA-107): the in-memory fake, or Langfuse
   * whenever its three settings are set, as the trace log.
   */
  readonly reading: ReadingLangfuse;
}

export interface IntegrationOptions {
  readonly failureRate?: number;
  readonly accessErrorRate?: number;
  readonly salt?: string;
  /** Scripted answers and outages for the fake intent engine. Tests and development only. */
  readonly intentScript?: FakeIntentScript;
  /** Told about each finished call to either model of the intent engine, live or fake: the logging seam. */
  readonly onIntentCall?: (call: IntentEngineCall) => void;
  /** Where `INTENT_ENGINE`, the two keys and the Langfuse settings are read from. The process environment unless a test says otherwise. */
  readonly env?: IntentEnv;
}

function intentEngine(options: IntegrationOptions): IntentEngine {
  const keys = liveIntentKeys(options.env ?? process.env);
  const engine =
    keys === null ? createFakeIntentEngine({ script: options.intentScript }) : withBreaker(createLiveIntentEngine(keys));
  return options.onIntentCall === undefined ? engine : observeIntentEngine(engine, options.onIntentCall);
}

function traceLog(options: IntegrationOptions): TraceLog {
  const keys = langfuseKeys(options.env ?? process.env);
  return keys === null ? createFakeTraceLog() : createLiveTraceLog(keys);
}

function reading(options: IntegrationOptions): ReadingLangfuse {
  const keys = langfuseKeys(options.env ?? process.env);
  return keys === null ? createFakeReadingLangfuse() : createReadingLangfuse(createLangfuseRequest(keys));
}

export function createIntegrations(options: IntegrationOptions = {}): Integrations {
  return {
    payments: createFakePsp({ failureRate: options.failureRate, salt: options.salt }),
    access: accessProviders({ errorRate: options.accessErrorRate, salt: options.salt }),
    email: createFakeSender({ channel: 'email', salt: options.salt }),
    sms: createFakeSender({ channel: 'sms', salt: options.salt }),
    intent: intentEngine(options),
    traceLog: traceLog(options),
    reading: reading(options),
  };
}

export * from './types';
export { createFakePsp, defaultMethodFor } from './payment/fake-psp';
export { createFakeSender } from './email/fake-sender';
export {
  type FakeIntentCall,
  type FakeIntentEngine,
  type FakeIntentScript,
  type ScriptedAnswer,
  FAKE_DECIDE_TOKENS,
  FAKE_READ_TOKENS,
  createFakeIntentEngine,
  parseFakeIntentScript,
} from './intent/fake-engine';
export { type Breaker, withBreaker } from './intent/breaker';
export {
  type IntentFetch,
  type LiveIntentEngineOptions,
  GRUNDEN_MODEL,
  INTENT_MODEL_PRICES,
  JEV_MODEL,
  createCandidateIntentEngine,
  createLiveIntentEngine,
  intentModelPrices,
} from './intent/live-engine';
export { type IntentEnv, type LiveIntentKeys, liveIntentKeys, observeIntentEngine } from './intent/select';
export { type FakeTraceLog, type FakeTraceLogOptions, createFakeTraceLog } from './langfuse/fake-trace-log';
export {
  type LangfuseAnswer,
  type LangfuseFetch,
  type LangfuseRequest,
  type LiveTraceLogOptions,
  createLangfuseRequest,
  createLiveTraceLog,
} from './langfuse/live-trace-log';
export { type LangfuseKeys, langfuseKeys } from './langfuse/select';
export { accessProviderFor, accessProviders } from './access/registry';
export { parseWallClock } from './access/provider-b';
export { offsetOf } from './access/provider-a';
