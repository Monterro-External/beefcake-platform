/**
 * One ask of the intent box: typed text in, ranked intent cards out.
 *
 * In order (ADR-0010): count the ask against the tenant's daily cap, look the
 * typed words up in the tenant's own members, ask the decision model once with
 * every question for this pause, and build at
 * most three intent cards, each with a state per field and, once its required
 * fields are filled, its consequence or refusal from the intent's preview.
 *
 * The route handler next door calls this with the session's scope and role. It
 * is the seam the unit tests use, with a seeded database and the fake engine.
 * Only the vendor call is awaited; the lookups are synchronous.
 */

import * as membersRepo from '@/db/repositories/members';
import type { TenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import type { PlainDate } from '@/domain/dates';
import type { LookedUp } from '@/domain/intent-log';
import {
  type AskAnswer,
  INTENTS,
  type IntentCard,
  type MemberCandidate,
  buildFields,
  buildQuestions,
  filledValues,
  intentsFor,
  rankIntents,
} from '@/domain/intents';
import type { Integrations } from '@/integrations';
import type { Locale } from '@/lib/format';
import { type AskCounts, countsWithinCap, processAskCounts } from './ask-cap';
import { INTENT_PREVIEWS } from './previews';

/** Longer text than this is cut: nobody types a task this long, and the vendor is paid by length. */
export const MAX_ASK_TEXT = 300;

/** Values staff set by hand, by intent id and then field id. */
export type PinnedValues = Readonly<Record<string, Readonly<Record<string, string>>>>;

export interface AskInput {
  readonly text: string;
  /** The asking user's role. An intent the role may not do gets no intent card. */
  readonly role: string;
  /** Today where the tenant is, as the server actions see it. */
  readonly today: PlainDate;
  /**
   * The instant of the ask. The route always gives it; with it the ask counts
   * towards the tenant's daily cap for `today`. A test that is not about the
   * cap leaves it out and is not counted.
   */
  readonly now?: Date;
  readonly pinned?: PinnedValues;
  /** Intent ids whose intent cards are on screen now: those stay down to the stay threshold. */
  readonly shown?: readonly string[];
  /** The request's abort signal, passed on to the vendor. */
  readonly signal?: AbortSignal;
  /** Told who the typed words found, for masking the log of the ask (`_intent/log.ts`). */
  readonly onLookup?: (lookedUp: LookedUp) => void;
}

/** `aborted` when a newer ask replaced this one: not an answer, and not a failure. */
export type AskOutcome = AskAnswer | { readonly aborted: true };

const NO_CARDS: AskAnswer = { available: true, cards: [] };

export async function askIntents(
  scope: TenantScope,
  input: AskInput,
  integrations: Pick<Integrations, 'intent'>,
  counts: AskCounts = processAskCounts(),
): Promise<AskOutcome> {
  const settings = tenantsRepo.getSettings(scope);
  // Off until the owner turns it on: nothing is looked up and nothing is asked.
  if (!settings.flags.intent_box) return { available: false };

  const text = input.text.trim().slice(0, MAX_ASK_TEXT);
  const intents = intentsFor(input.role);
  if (text === '' || intents.length === 0) return NO_CARDS;
  // Above the daily cap the box hides until midnight where the tenant is; the vendor is not called.
  if (input.now !== undefined && !countsWithinCap(scope, input.today, input.now, counts)) return { available: false };

  const lookup = membersRepo.lookUpMembers(scope, text);
  input.onLookup?.({ names: lookup.candidates.map((candidate) => candidate.name), words: lookup.search.split(' ') });
  const answer = await integrations.intent.decide(
    // The model chooses among every intent, so a task this role may not do is read as that task
    // and gets no intent card, instead of the nearest task the role may do.
    { text, questions: buildQuestions(intents, lookup.candidates, INTENTS) },
    input.signal,
  );
  if (!answer.ok) return answer.reason === 'aborted' ? { aborted: true } : { available: false };

  const tenant = tenantsRepo.requireTenant(scope);
  const cards = rankIntents(intents, answer.answers, input.shown).map(({ intent, probability }): IntentCard => {
    const pinned = input.pinned?.[intent.id] ?? {};
    const fields = buildFields(intent, answer.answers, {
      today: input.today,
      text,
      candidates: lookup.candidates,
      tooManyMembers: lookup.candidates.length === 0 && lookup.total > 0 ? lookup.total : null,
      pinned,
      pinnedMembers: pinnedMembers(scope, intent.fields, pinned),
    });
    const values = filledValues(fields);
    const preview =
      values === null
        ? null
        : INTENT_PREVIEWS[intent.id](
            {
              scope,
              settings,
              today: input.today,
              locale: tenant.locale as Locale,
              tenantName: tenant.name,
              search: lookup.search,
            },
            values,
          );
    const carriesOut = preview?.ok === true && 'confirm' in preview ? preview : null;
    return {
      intentId: intent.id,
      name: intent.name,
      area: intent.area,
      kind: intent.kind,
      probability,
      fields,
      consequence: carriesOut?.consequence ?? null,
      comparison: carriesOut?.comparison ?? null,
      refusal: preview?.ok === false ? preview.refusal : null,
      confirm: carriesOut?.confirm ?? null,
      answer: preview?.ok === true && 'answer' in preview ? preview.answer : null,
    };
  });
  return { available: true, cards };
}

/** The members behind hand-picked member values, read through the tenant's own scope. */
function pinnedMembers(
  scope: TenantScope,
  fields: readonly { readonly id: string; readonly kind: string }[],
  pinned: Readonly<Record<string, string>>,
): MemberCandidate[] {
  return fields
    .filter((field) => field.kind === 'member')
    .map((field) => pinned[field.id])
    .filter((memberId) => memberId !== undefined)
    .map((memberId) => membersRepo.memberCandidate(scope, memberId))
    .filter((member) => member !== null);
}
