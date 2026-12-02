/**
 * One phrase through the intent box's own ask (`askIntents()`), with any
 * intent engine: the measurement sees what staff would see, thresholds, lookup
 * and typed details included. The ask is not counted towards the daily cap.
 */

import { askIntents, mayOpenAs } from '@/app/(tenant)/app/_intent/ask';
import type { TenantScope } from '@/db/repositories/scope';
import type { PlainDate } from '@/domain/dates';
import { type IntentPick, type ViewLinkPick, topIntent, topViewLink } from '@/domain/intent-calibration';
import type { CatalogueEntry } from '@/domain/intent-catalogue';
import { answerOf } from '@/domain/intent-evals';
import { type DecisionAnswers, INTENT_QUESTION, intentsFor } from '@/domain/intents';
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
  const observed = observeIntentEngine(options.engine, ({ text: _text, ...call }) => {
    calls.push(call);
  });
  // The decision model's answer to the intent question, for calibration (BCPLA-111): the cards only show what passed `appear`.
  let intentAnswers: DecisionAnswers | null = null;
  const engine: typeof observed = {
    ...observed,
    decide: async (request, signal) => {
      const outcome = await observed.decide(request, signal);
      if (outcome.ok && intentAnswers === null && INTENT_QUESTION in request.questions) intentAnswers = outcome.answers;
      return outcome;
    },
  };

  // Read through a function: the ask assigns it inside the engine's call, out of the narrowing's sight.
  const answered = (): DecisionAnswers | null => intentAnswers;

  return async (text, role) => {
    calls = [];
    intentAnswers = null;
    const asking = role ?? options.role ?? 'owner';
    const outcome = await askIntents(
      options.scope,
      {
        text,
        role: asking,
        today: options.today,
        ...(options.catalogue === undefined ? {} : { catalogue: options.catalogue }),
      },
      { intent: engine },
    );
    const made = calls;
    const answers = answered();
    const pick: IntentPick | null = answers === null ? null : topIntent(intentsFor(asking), answers);
    // The view link the ask would offer, whatever its cut-off (BCPLA-119): the link only shows at `viewLink`.
    const viewPick: ViewLinkPick | null = answers === null ? null : topViewLink(intentsFor(asking), answers, mayOpenAs(asking));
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
      pick,
      viewPick,
    };
  };
}
