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
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(p * sorted.length)));
  return sorted[rank - 1] ?? null;
}

/** The cost of 1,000 asks that each used as many tokens as these did on average. Null for no asks. */
export function costPerThousandAsks(tokensPerAsk: readonly number[], price: ModelPrice): number | null {
  if (tokensPerAsk.length === 0) return null;
  const average = tokensPerAsk.reduce((total, tokens) => total + tokens, 0) / tokensPerAsk.length;
  return (average * 1000 * price.perMillionTokens) / 1_000_000;
}

const MODELS: readonly MeasuredModel[] = ['decide', 'read'];

/** An ask's time for one model: its calls to that model added up. Null when it made none. */
function askTime(ask: TimedAsk, model: MeasuredModel): number | null {
  const calls = ask.calls.filter((call) => call.model === model);
  return calls.length === 0 ? null : calls.reduce((total, call) => total + call.elapsedMs, 0);
}

/** An ask's tokens for one model: 0 when it made no call, null when a call did not say. */
function askTokens(ask: TimedAsk, model: MeasuredModel): number | null {
  let total = 0;
  for (const call of ask.calls) {
    if (call.model !== model) continue;
    if (typeof call.tokens !== 'number') return null;
    total += call.tokens;
  }
  return total;
}

function row(
  asks: readonly TimedAsk[],
  model: MeasuredModel,
  version: string,
  lang: string | null,
  price: ModelPrice | null,
): SpeedAndCost {
  const times = asks.flatMap((ask) => {
    const time = askTime(ask, model);
    return time === null ? [] : [time];
  });
  const tokens = asks.flatMap((ask) => {
    const used = askTokens(ask, model);
    return used === null ? [] : [used];
  });
  return {
    model,
    version,
    lang,
    p50Ms: percentile(times, 0.5),
    p95Ms: percentile(times, 0.95),
    costPerThousandAsks: price === null ? null : costPerThousandAsks(tokens, price),
    currency: price?.currency ?? null,
    placeholderPrice: price?.placeholder ?? false,
  };
}

/**
 * Each model's speed and cost: over every language, then per language in the
 * order they first appear. An ask's time for a model is the sum of its calls
 * to that model, and only asks that called it are timed. An ask's tokens are
 * the sum of its calls' tokens, 0 when it made none, and it is left out of the
 * cost when a call did not report its tokens.
 */
export function speedAndCost(asks: readonly TimedAsk[], versions: ModelVersions, prices: ModelPrices): SpeedAndCost[] {
  const langs = [...new Set(asks.map((ask) => ask.lang))];
  return MODELS.flatMap((model) => [
    row(asks, model, versions[model], null, prices[model]),
    ...langs.map((lang) =>
      row(
        asks.filter((ask) => ask.lang === lang),
        model,
        versions[model],
        lang,
        prices[model],
      ),
    ),
  ]);
}
