/**
 * One phrase through the intent box's own ask (`askIntents()`), with any
 * intent engine: the measurement sees what staff would see, thresholds, lookup
 * and typed details included. The ask is not counted towards the daily cap.
 */

import { askIntents } from '@/app/(tenant)/app/_intent/ask';
import type { TenantScope } from '@/db/repositories/scope';
import type { PlainDate } from '@/domain/dates';
import type { CatalogueEntry } from '@/domain/intent-catalogue';
import { answerOf } from '@/domain/intent-evals';
import { type IntentEngine, observeIntentEngine } from '@/integrations';
import type { Role } from '@/lib/session';
import type { MeasuredAsk, MeasuredCall } from './run';

export interface MeasuredAskOptions {
  readonly scope: TenantScope;
  readonly engine: IntentEngine;
  /** Today where the tenant is. */
  readonly today: PlainDate;
  /** The role that asks when the ask names none. The owner gets a card for every intent. */
  readonly role?: Role;
  /** What the decision model chooses among. The whole intent catalogue when left out. */
  readonly catalogue?: readonly CatalogueEntry[];
}

export function measuredAsk(options: MeasuredAskOptions): MeasuredAsk {
  let calls: MeasuredCall[] = [];
  const engine = observeIntentEngine(options.engine, ({ text: _text, ...call }) => {
    calls.push(call);
  });

  return async (text, role) => {
    calls = [];
    const outcome = await askIntents(
      options.scope,
      {
        text,
        role: role ?? options.role ?? 'owner',
        today: options.today,
        ...(options.catalogue === undefined ? {} : { catalogue: options.catalogue }),
      },
      { intent: engine },
    );
    const made = calls;
    if ('aborted' in outcome) return { ok: false, message: 'The ask was aborted.', calls: made };
    if (!outcome.available) {
      const failed = made.find((call) => !call.ok);
      const message =
        failed === undefined
          ? 'The intent box is not available to this tenant.'
          : `The ${failed.model} model was ${failed.reason ?? 'unavailable'}${failed.status === undefined ? '' : ` (HTTP ${failed.status})`}.`;
      return { ok: false, message, calls: made };
    }
    return {
      ok: true,
      answer: answerOf(outcome.cards, outcome.signpost ?? null, outcome.view?.viewId ?? null),
      cards: outcome.cards.map((card) => ({
        intentId: card.intentId,
        probability: card.probability,
        fields: card.fields.map((field) => ({
          id: field.id,
          state: field.state,
          value: field.valueLabel ?? field.candidates[0]?.label ?? null,
        })),
      })),
      calls: made,
    };
  };
}
