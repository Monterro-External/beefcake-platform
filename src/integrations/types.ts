/**
 * Integration boundaries.
 *
 * Beefcake talks to three classes of external system: a payment provider per
 * market, a door-controller vendor per site, and an email/SMS gateway. None of
 * them run in development or CI, so each has an interface here and a fake in the
 * folder next to it. The fakes are deterministic and write everything they would
 * have sent to the `outbox` table, which is what makes "did the job actually
 * notify the member" inspectable in a test and in the UI.
 *
 * Rules for anything added here:
 *  - The interface describes the *vendor's* model, not ours. Adapters translate.
 *  - Adapters never write to the domain tables. They return values.
 *  - A fake must produce the same answer for the same input, always.
 */

import type { Currency } from '@/domain/money';
import type { IntentTrace, TraceScore } from '@/domain/intent-log';
import type { DecisionAnswers, DecisionQuestions } from '@/domain/intents';
import type { FailureCode } from '@/domain/retry-policy';

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export type PaymentMethod = 'autogiro' | 'avtalegiro' | 'card' | 'mobilepay' | 'vipps';

export interface ChargeRequest {
  readonly reference: string;
  readonly tenantId: string;
  readonly memberId: string;
  readonly mandateId: string | null;
  readonly amountMinor: number;
  readonly currency: Currency;
  readonly method: PaymentMethod;
  readonly attempt: number;
  readonly attemptedAt: Date;
  readonly description: string;
}

export type ChargeOutcome =
  | { readonly status: 'succeeded'; readonly providerRef: string; readonly settledAt: Date }
  | { readonly status: 'failed'; readonly providerRef: string; readonly failureCode: FailureCode; readonly message: string };

export interface PaymentProvider {
  readonly name: string;
  readonly supports: readonly PaymentMethod[];
  charge(request: ChargeRequest): ChargeOutcome;
}

// ---------------------------------------------------------------------------
// Access hardware
// ---------------------------------------------------------------------------

export type AccessProviderName = 'access-provider-a' | 'access-provider-b';

/** One entry in the offline allow-list pushed to a door controller. */
export interface AccessGrant {
  readonly cardId: string;
  readonly memberId: string;
  /** Inclusive plain-date window the card is valid for. */
  readonly validFrom: string;
  readonly validTo: string;
}

export interface AccessSyncRequest {
  readonly siteId: string;
  readonly siteTimezone: string;
  readonly grants: readonly AccessGrant[];
  readonly at: Date;
}

export type AccessSyncOutcome =
  | { readonly status: 'ok'; readonly accepted: number; readonly controllerVersion: string }
  | { readonly status: 'error'; readonly message: string; readonly retryable: boolean };

/**
 * A raw check-in as the vendor reports it. The two vendors disagree about
 * timestamps and the adapters are what reconcile them, so this stays deliberately
 * untyped-ish: `timestamp` is whatever string the vendor sends.
 */
export interface RawCheckIn {
  readonly cardId: string;
  readonly doorId: string;
  /** Vendor-specific format. See each adapter. */
  readonly timestamp: string;
  readonly granted: boolean;
}

export interface NormalisedCheckIn {
  readonly cardId: string;
  readonly doorId: string;
  /** UTC instant of the swipe. */
  readonly at: Date;
  /** Site-local calendar day, 'YYYY-MM-DD'. */
  readonly localDay: string;
  readonly granted: boolean;
}

export interface AccessProvider {
  readonly name: AccessProviderName;
  push(request: AccessSyncRequest): AccessSyncOutcome;
  /** Translate a vendor payload into our own model. */
  normalise(raw: RawCheckIn, siteTimezone: string): NormalisedCheckIn;
  /** Format an instant the way this vendor would report it. Used by the seed. */
  formatTimestamp(at: Date, siteTimezone: string): string;
}

// ---------------------------------------------------------------------------
// Email and SMS
// ---------------------------------------------------------------------------

export type MessageTemplate =
  | 'welcome'
  | 'receipt'
  | 'payment_failed'
  | 'payment_retry_scheduled'
  | 'payment_abandoned'
  | 'freeze_confirmed'
  | 'freeze_ending'
  | 'cancellation_confirmed'
  | 'booking_confirmed'
  | 'waitlist_promoted'
  | 'class_cancelled';

export interface Message {
  readonly to: string;
  readonly template: MessageTemplate;
  readonly locale: string;
  readonly variables: Record<string, string | number>;
  readonly at: Date;
}

export type SendOutcome =
  | { readonly status: 'queued'; readonly messageId: string }
  | { readonly status: 'rejected'; readonly reason: string };

export interface EmailSender {
  readonly name: string;
  send(message: Message): SendOutcome;
}

// ---------------------------------------------------------------------------
// Intent engine (ADR-0010)
// ---------------------------------------------------------------------------

/**
 * The two models behind the intent box. The decision model picks among fixed
 * options and gives each a probability; the generative model copies typed
 * details (a name, an email) out of the text.
 */
export const INTENT_MODELS = ['decide', 'read'] as const;
export type IntentModel = (typeof INTENT_MODELS)[number];

export interface DecideRequest {
  /** What staff typed, as typed. */
  readonly text: string;
  readonly questions: DecisionQuestions;
}

/** Why a model gave no answer. `aborted` is the caller's own signal, never a failure. */
export interface IntentEngineFailure {
  readonly ok: false;
  readonly reason: 'unavailable' | 'aborted';
  readonly message: string;
  /** The vendor's HTTP status when it answered with one, such as 429. Never set by the fake. */
  readonly status?: number;
}

export type DecideOutcome =
  | {
      readonly ok: true;
      readonly answers: DecisionAnswers;
      /** Tokens the vendor billed for the call, when it says. */
      readonly tokens?: number | null;
    }
  | IntentEngineFailure;

export interface ReadRequest {
  readonly text: string;
  /** Detail id to what to copy out of the text, such as `email: "an email address"`. */
  readonly details: Readonly<Record<string, string>>;
}

export type ReadOutcome =
  | {
      readonly ok: true;
      readonly values: Readonly<Record<string, string | null>>;
      readonly tokens?: number | null;
    }
  | IntentEngineFailure;

/**
 * Both calls are asynchronous, the only ones below a page that are, and
 * neither throws: an outage is an outcome. `signal` is the request's own abort
 * signal, passed on so a replaced ask stops at the vendor too.
 */
export interface IntentEngine {
  readonly name: string;
  /** The model version behind each call. Pinned constants for the live engine, `fake` for the fake. */
  readonly versions: Readonly<Record<IntentModel, string>>;
  decide(request: DecideRequest, signal?: AbortSignal): Promise<DecideOutcome>;
  read(request: ReadRequest, signal?: AbortSignal): Promise<ReadOutcome>;
}

/**
 * One finished call to either model, as `IntegrationOptions.onIntentCall` gets
 * it: what logging after the response is built from. `text` is what staff
 * typed, unmasked: mask it before it leaves the server.
 */
export interface IntentEngineCall {
  readonly model: IntentModel;
  /** The engine's name: `live-intent-engine` or `fake-intent-engine`. */
  readonly engine: string;
  readonly version: string;
  readonly text: string;
  readonly ok: boolean;
  readonly reason?: IntentEngineFailure['reason'];
  readonly status?: number;
  readonly tokens?: number | null;
  readonly elapsedMs: number;
}

// ---------------------------------------------------------------------------
// Trace log: Langfuse (ADR-0010)
// ---------------------------------------------------------------------------

/** A trace as the trace log lists it back: enough to decide whether it has been kept long enough. */
export interface StoredTrace {
  readonly id: string;
  readonly name: string;
  /** The instant the trace is dated, as an ISO string. */
  readonly at: string;
  /** Whose it is: for an ask, the tenant id. */
  readonly userId?: string | null;
}

export type TraceLogOutcome = { readonly ok: true } | { readonly ok: false; readonly message: string };

export type TraceEraseOutcome =
  | { readonly ok: true; readonly deleted: number }
  | { readonly ok: false; readonly message: string };

export type TraceListOutcome =
  | { readonly ok: true; readonly traces: readonly StoredTrace[] }
  | { readonly ok: false; readonly message: string };

/**
 * Where the intent box's asks are logged, and deleted from when they are old:
 * Langfuse, or the in-memory fake. Asynchronous like the intent engine, and
 * like it no call throws: a log that fails is an outcome the caller drops.
 * A trace is already masked when it gets here (`askTrace()`).
 */
export interface TraceLog {
  readonly name: string;
  send(trace: IntentTrace): Promise<TraceLogOutcome>;
  /** The traces of one name dated before an instant, oldest first, at most a night's worth. */
  tracesBefore(query: { readonly name: string; readonly before: Date }): Promise<TraceListOutcome>;
  /** Delete by id. Deleting a trace that is already gone is not a failure. */
  deleteTraces(ids: readonly string[]): Promise<TraceLogOutcome>;
  /** Delete every trace filed under one tenant id (`userId`), for a tenant that leaves. */
  deleteTenantTraces(tenantId: string): Promise<TraceEraseOutcome>;
  /**
   * Add a score to a trace (`traceScore()`): an intent card's outcome, for one.
   * A score with the same id replaces the one before, so sending it twice is harmless.
   */
  score(score: TraceScore): Promise<TraceLogOutcome>;
}
