/**
 * One ask of the intent box: typed text in, ranked intent cards out.
 *
 * In order (ADR-0010): count the ask against the tenant's daily cap, look the
 * typed words up in the tenant's own members, ask the decision model once with
 * every question for this pause, and build at
 * most three intent cards, each with a state per field and, once its required
 * fields are filled, its consequence or refusal from the intent's preview.
 *
 * Only when the first intent card has a typed-detail field (a name, an email)
 * there is a third step: the generative model copies the typed details out of
 * the text, and the decision model is asked whether the text states each value
 * read out. The cards are handed to `onOpen` before that step, so the intent
 * card opens on the decision model's answer and does not wait. A failure of the
 * generative model only leaves the typed details empty. A failure of the
 * decision model hides the box, and is written to the tenant's errors at most
 * once every ten minutes (`engine-outage.ts`).
 *
 * The route handler next door calls this with the session's scope and role. It
 * is the seam the unit tests use, with a seeded database and the fake engine.
 * Only the vendor call is awaited; the lookups are synchronous.
 */

import * as membersRepo from '@/db/repositories/members';
import type { TenantScope } from '@/db/repositories/scope';
import * as subscriptionsRepo from '@/db/repositories/subscriptions';
import * as tenantsRepo from '@/db/repositories/tenants';
import type { PlainDate, Timezone } from '@/domain/dates';
import { INTENT_CATALOGUE } from '@/domain/intent-catalogue';
import { msUntilNextLocalDay } from '@/domain/intent-limits';
import type { LookedUp } from '@/domain/intent-log';
import { PERSONAL_DATA_NOTICE } from '@/domain/intent-opt-in';
import {
  type AskAnswer,
  type CatalogueEntry,
  type FieldChoices,
  type IntentCard,
  type MemberCandidate,
  type TypedReadings,
  buildFields,
  buildQuestions,
  buildStatedQuestions,
  chosenSignpost,
  filledValues,
  holdsPersonalData,
  intentsFor,
  rankIntents,
  typedDetailsToRead,
  typedReadings,
} from '@/domain/intents';
import type { Integrations } from '@/integrations';
import type { Role } from '@/lib/session';
import { type AskCounts, countsWithinCap, processAskCounts } from './ask-cap';
import { recordEngineOutage } from './engine-outage';
import { INTENT_PREVIEWS } from './previews';

/** Longer text than this is cut: nobody types a task this long, and the vendor is paid by length. */
export const MAX_ASK_TEXT = 300;

/** Values staff set by hand, by intent id and then field id. */
export type PinnedValues = Readonly<Record<string, Readonly<Record<string, string>>>>;

export interface AskInput {
  readonly text: string;
  /** The asking user's role. An intent the role may not do gets no intent card. */
  readonly role: Role;
  /** Today where the tenant is, as the server actions see it. */
  readonly today: PlainDate;
  /**
   * The instant of the ask. The route always gives it; with it the ask counts
   * towards the tenant's daily cap for `today`. A test that is not about the
   * cap leaves it out and is not counted.
   */
  readonly now?: Date;
  /** Where the tenant is: a capped answer then says how long until its next local day. */
  readonly timezone?: Timezone;
  readonly pinned?: PinnedValues;
  /** Intent ids whose intent cards are on screen now: those stay down to the stay threshold. */
  readonly shown?: readonly string[];
  /**
   * What the decision model chooses among. The whole intent catalogue when
   * left out; a measurement passes it without Something else to compare.
   */
  readonly catalogue?: readonly CatalogueEntry[];
  /** The request's abort signal, passed on to the vendor. */
  readonly signal?: AbortSignal;
  /**
   * Called with the intent cards as the decision model's answer gives them,
   * when typed details are still to be read: the intent card opens on this and
   * the answer the ask returns replaces it. Not called when nothing is read.
   */
  readonly onOpen?: (answer: AskAnswer) => void;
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
  if (input.now !== undefined && !countsWithinCap(scope, input.today, input.now, counts)) {
    return input.timezone === undefined
      ? { available: false }
      : { available: false, reaskInMs: msUntilNextLocalDay(input.now, input.timezone) };
  }

  const lookup = membersRepo.lookUpMembers(scope, text);
  input.onLookup?.({ names: lookup.candidates.map((candidate) => candidate.name), words: lookup.search.split(' ') });
  const choices = tenantChoices(scope);
  const answer = await integrations.intent.decide(
    // The model chooses among the whole catalogue: every intent, so a task this role may not do is
    // read as that task and gets no intent card, and the signposts and Something else, so a task
    // the box has no intent card for is not read as the nearest intent (ADR-0011).
    { text, questions: buildQuestions(intents, lookup.candidates, input.catalogue ?? INTENT_CATALOGUE, choices) },
    input.signal,
  );
  if (!answer.ok) {
    if (answer.reason === 'aborted') return { aborted: true };
    // The box hides for everyone at the tenant: support gets a row on the Errors card.
    if (input.now !== undefined) recordEngineOutage(scope, answer, input.now);
    return { available: false };
  }

  const tenant = tenantsRepo.requireTenant(scope);
  const ranked = rankIntents(intents, answer.answers, input.shown);
  // A signpost or Something else ranked first: no intent card opens (BCPLA-112 offers its view link).
  const signpost = chosenSignpost(answer.answers);
  if (signpost !== null) return { available: true, cards: [], signpost };
  const personalDataNotice = holdsPersonalData(answer.answers) ? PERSONAL_DATA_NOTICE : null;
  type Ranked = (typeof ranked)[number];
  /** One intent card. The typed details, as far as they are read, belong to the first card. */
  const cardWith = (typed: TypedReadings) => ({ intent, probability }: Ranked, index: number): IntentCard => {
    const pinned = input.pinned?.[intent.id] ?? {};
    const fields = buildFields(intent, answer.answers, {
      today: input.today,
      text,
      candidates: lookup.candidates,
      tooManyMembers: lookup.candidates.length === 0 && lookup.total > 0 ? lookup.total : null,
      pinned,
      pinnedMembers: pinnedMembers(scope, intent.fields, pinned),
      choices,
      typed: index === 0 ? typed : {},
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
              locale: tenant.locale,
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
      personalDataNotice,
    };
  };
  const unread: AskAnswer = { available: true, cards: ranked.map(cardWith({})) };

  // Step 3, for the first intent card only, and only for details staff have not typed in by hand.
  const [first] = ranked;
  const details = first === undefined ? {} : typedDetailsToRead(first.intent, input.pinned?.[first.intent.id]);
  if (first === undefined || Object.keys(details).length === 0) return unread;
  input.onOpen?.(unread);

  const read = await integrations.intent.read({ text, details }, input.signal);
  if (!read.ok) return read.reason === 'aborted' ? { aborted: true } : unread;
  const questions = buildStatedQuestions(first.intent, read.values);
  if (Object.keys(questions).length === 0) return unread;

  // A value nobody checked is not shown: the typed details stay empty for staff to fill in.
  const check = await integrations.intent.decide({ text, questions }, input.signal);
  if (!check.ok) return check.reason === 'aborted' ? { aborted: true } : unread;
  return { available: true, cards: ranked.map(cardWith(typedReadings(first.intent, read.values, check.answers))) };
}

/** The tenant's sites and active plans: the allowed values of those fields on every ask. */
function tenantChoices(scope: TenantScope): FieldChoices {
  return {
    sites: tenantsRepo.listSites(scope).map((site) => ({
      value: site.id,
      label: site.name,
      criteria: `The text names the site ${site.name}.`,
    })),
    plans: subscriptionsRepo.listPlans(scope, { activeOnly: true }).map((plan) => ({
      value: plan.id,
      label: plan.name,
      criteria: `The text names the plan ${plan.name}.`,
    })),
  };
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
