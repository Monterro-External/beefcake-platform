/**
 * Speed and cost of the intent engine in a measurement (BCPLA-103): each
 * model's time per ask (p50, p95) and its cost per 1,000 asks, from the token
 * use the vendor reports and a price per pinned model version. Reported beside
 * the bar, never held to one (no bar until the pilot has data, Spec BCPLA-101).
 */

import type { ModelVersions } from './intent-evals';

/** The two models of an ask: the decision model and the generative one. */
export type MeasuredModel = keyof ModelVersions;

/**
 * What a model version costs per million tokens, as the vendor counts them.
 * A report figure in the vendor's billing currency, not an amount in the
 * company's books, so it is not `Money` (ADR-0002 is about tenants' money).
 */
export interface ModelPrice {
  readonly currency: string;
  /** Major units, such as 0.3 for 0.30 USD per million tokens. */
  readonly perMillionTokens: number;
  /** True while the price is not the vendor's own: the cost is then only an illustration. */
  readonly placeholder: boolean;
}

export type ModelPrices = Readonly<Record<MeasuredModel, ModelPrice | null>>;

/** One model call of an ask, as far as speed and cost need it. */
export interface TimedCall {
  readonly model: MeasuredModel;
  readonly tokens?: number | null;
  readonly elapsedMs: number;
}

export interface TimedAsk {
  readonly lang: string;
  readonly calls: readonly TimedCall[];
}

/** One model's figures, over every language (`lang` null) or one. */
export interface SpeedAndCost {
  readonly model: MeasuredModel;
  readonly version: string;
  readonly lang: string | null;
  readonly p50Ms: number | null;
  readonly p95Ms: number | null;
  /** In the price's currency, major units. Null when unpriced or no ask reported its tokens. */
  readonly costPerThousandAsks: number | null;
  readonly currency: string | null;
  readonly placeholderPrice: boolean;
}

/** The nearest-rank percentile (`p` from 0 to 1) of `values`, in any order. Null for none. */
export function percentile(_values: readonly number[], _p: number): number | null {
  throw new Error('not implemented');
}

/** The cost of 1,000 asks that each used as many tokens as these did on average. Null for no asks. */
export function costPerThousandAsks(_tokensPerAsk: readonly number[], _price: ModelPrice): number | null {
  throw new Error('not implemented');
}

/**
 * Each model's speed and cost: over every language, then per language in the
 * order they first appear. An ask's time for a model is the sum of its calls
 * to that model, and only asks that called it are timed. An ask's tokens are
 * the sum of its calls' tokens, 0 when it made none, and it is left out of the
 * cost when a call did not report its tokens.
 */
export function speedAndCost(
  _asks: readonly TimedAsk[],
  _versions: ModelVersions,
  _prices: ModelPrices,
): SpeedAndCost[] {
  throw new Error('not implemented');
}
