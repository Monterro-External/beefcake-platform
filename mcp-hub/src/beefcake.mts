// Beefcake as a system under the hub (BCPRO-160): three read-only tools, the
// intent box's do and change intents as cards, and one skill. Every read goes
// through the site's own repositories with a TenantScope, exactly as a page
// does; nothing here queries a table itself, and nothing here writes.
//
// Run from the repository root, so `@/` and `data/beefcake.db` resolve as they
// do for the site: `npm run system:beefcake` in mcp-hub does that.
//
// Spike shortcut: there is no sign-in yet, so the process is bound to one
// tenant by BEEFCAKE_TENANT and offers the intents of one role, BEEFCAKE_ROLE
// (owner unless set). In the product these tools belong in the site, running
// as the signed-in staff user.

import { fileURLToPath } from 'node:url';

import { McpServer } from '@modelcontextprotocol/server';
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';
import { z } from 'zod';

import { pinnedMembers, tenantChoices } from '../../src/app/(tenant)/app/_intent/ask.ts';
import { INTENT_PREVIEWS } from '../../src/app/(tenant)/app/_intent/previews.ts';
import * as membersRepo from '../../src/db/repositories/members.ts';
import { tenantScope } from '../../src/db/repositories/scope.ts';
import * as subscriptionsRepo from '../../src/db/repositories/subscriptions.ts';
import * as tenantsRepo from '../../src/db/repositories/tenants.ts';
import { planCancellation } from '../../src/domain/cancellation.ts';
import { type CardField, type FieldChoices, type IntentCard, type IntentDescription, type IntentField, buildFields, filledValues, intentsFor } from '../../src/domain/intents.ts';
import { effectiveStatus } from '../../src/domain/subscriptions.ts';
import { timezoneForCountry } from '../../src/jobs/runner.ts';
import { clock } from '../../src/lib/clock.ts';
import { amount } from '../../src/lib/format.ts';
import { portFrom, serveMcp } from './serve.mts';

const tenantId = process.env.BEEFCAKE_TENANT;
if (tenantId === undefined || tenantId === '') {
    throw new Error('BEEFCAKE_TENANT is not set. Give the tenant id the tools answer for, for example ten_0000007 (Puls Träning in the small seed).');
}
const scope = tenantScope(tenantId);
// Fails at start, not on the first question, when the tenant is not in this database.
const tenant = tenantsRepo.requireTenant(scope);
const timezone = timezoneForCountry(tenant.country);

const skills = await loadSkills(fileURLToPath(new URL('../systems/beefcake/skills', import.meta.url)), { prefix: 'beefcake', strict: true });

const memberId = z.string().describe('Beefcake member id, for example mem_000009f');

// ---------------------------------------------------------------------------
// Intent cards: the intent box's own cards, filled in by a chat instead of by
// the intent engine. The fields come from the intent's description
// (`INTENTS`), each value given is one set by hand, and the consequence, the
// comparison and the refusal come from the intent's preview: the same
// functions the site's ask uses, so a card here reads as it does there.
//
// A know intent is not a card here: find a member and show a subscription are
// the tools below, which return only what a model may see about a member.

const role = process.env.BEEFCAKE_ROLE ?? 'owner';
const cardIntents = intentsFor(role).filter((intent) => intent.kind !== 'know');
const cardToolName = (intent: IntentDescription): string => intent.id.replaceAll('-', '_');
/** The member is the hub's `memberId`; every other field goes by its own id. */
const paramOf = (field: IntentField): string => (field.kind === 'member' ? 'memberId' : field.id);

function optionsOf(field: IntentField, choices: FieldChoices): readonly { value: string; label: string }[] {
    if (field.kind !== 'choice') return [];
    return field.optionsFrom === undefined ? field.options : (choices[field.optionsFrom] ?? []);
}

function cardInput(intent: IntentDescription, choices: FieldChoices) {
    const shape: Record<string, z.ZodType> = {};
    for (const field of intent.fields) {
        const about = `${field.label}${field.required ? '' : ', optional'}`;
        switch (field.kind) {
            case 'member':
                shape[paramOf(field)] = memberId.optional();
                break;
            case 'choice':
                shape[field.id] = z.string().optional().describe(`${about}. One of: ${optionsOf(field, choices).map((option) => option.label).join(', ')}`);
                break;
            case 'number':
                shape[field.id] = z.union([z.number(), z.string()]).optional().describe(`${about}. A whole number from ${field.min} to ${field.max}${field.unit === undefined ? '' : ` ${field.unit.other}`}`);
                break;
            case 'date':
                shape[field.id] = z.string().optional().describe(`${about}. YYYY-MM-DD; today when left out`);
                break;
            case 'text':
                shape[field.id] = z.string().optional().describe(`${about}: ${field.reads}`);
                break;
            case 'on_off':
                shape[field.id] = z.union([z.boolean(), z.string()]).optional().describe(`${about}. ${field.defaultsTo ? 'Yes' : 'No'} when left out`);
                break;
        }
    }
    return z.object(shape);
}

/** What the chat or the view gave for a field, as the value a hand-set field carries. A choice may be given by its label. */
function asSetByHand(field: IntentField, raw: unknown, choices: FieldChoices): string | undefined {
    if (raw === undefined || raw === null) return undefined;
    if (field.kind === 'on_off' && typeof raw === 'boolean') return raw ? 'yes' : 'no';
    const text = String(raw).trim();
    if (field.kind !== 'choice' && field.kind !== 'on_off') return text;
    const same = (other: string): boolean => other.toLowerCase() === text.toLowerCase();
    return optionsOf(field, choices).find((option) => same(option.value) || same(option.label))?.value ?? text.toLowerCase();
}

function intentCard(intent: (typeof cardIntents)[number], args: Record<string, unknown>): IntentCard {
    const choices = tenantChoices(scope);
    const pinned: Record<string, string> = {};
    for (const field of intent.fields) {
        const value = asSetByHand(field, args[paramOf(field)], choices);
        if (value !== undefined) pinned[field.id] = value;
    }
    // The site's day, pinned to the seeded date locally: the same "today" the pages use.
    const today = clock().today(timezone);
    const fields = buildFields(intent, {}, { today, candidates: [], tooManyMembers: null, pinned, pinnedMembers: pinnedMembers(scope, intent.fields, pinned), choices });
    const values = filledValues(fields);
    const preview =
        values === null
            ? null
            : INTENT_PREVIEWS[intent.id]({ scope, settings: tenantsRepo.getSettings(scope), today, locale: tenant.locale, tenantName: tenant.name, search: '' }, values);
    const carriesOut = preview?.ok === true && 'confirm' in preview ? preview : null;
    return {
        intentId: intent.id,
        name: intent.name,
        area: intent.area,
        kind: intent.kind,
        probability: 1,
        fields,
        consequence: carriesOut?.consequence ?? null,
        comparison: carriesOut?.comparison ?? null,
        refusal: preview?.ok === false ? preview.refusal : null,
        confirm: carriesOut?.confirm ?? null,
        answer: null,
        personalDataNotice: null,
    };
}

const shown = (field: CardField): string => [field.valueLabel, field.unit].filter((part) => part !== null).join(' ');

/** The card as the model reads it: what is filled in, what is missing, and what it would do. */
function cardForModel(card: IntentCard): string {
    return JSON.stringify({
        task: card.name,
        filledIn: Object.fromEntries(card.fields.filter((field) => field.state === 'filled').map((field) => [field.label, shown(field)])),
        notAccepted: card.fields.filter((field) => field.rejected === true).map((field) => field.label),
        missing: card.fields.filter((field) => field.required && field.state !== 'filled').map((field) => field.label),
        ...(card.comparison === null ? {} : { change: `${card.comparison.label}: ${card.comparison.from} to ${card.comparison.to}` }),
        ...(card.consequence === null ? {} : { wouldDo: card.consequence }),
        ...(card.refusal === null ? {} : { refused: card.refusal }),
    });
}

function build(): McpServer {
    const mcp = new McpServer({ name: 'beefcake', version: '0.0.0' });

    const choices = tenantChoices(scope);
    for (const intent of cardIntents) {
        mcp.registerTool(
            cardToolName(intent),
            {
                title: intent.name,
                description: `${intent.description} Fills in the "${intent.name}" card with what staff said and says what it would do, or why it cannot be done. Leave out what staff did not say. Changes nothing.`,
                inputSchema: cardInput(intent, choices),
                annotations: { readOnlyHint: true },
                // Tells the hub the answer is a card to draw, not a part of the member overview.
                _meta: { card: true },
            },
            (args) => {
                const card = intentCard(intent, args as Record<string, unknown>);
                return { content: [{ type: 'text', text: cardForModel(card) }], structuredContent: { card } };
            },
        );
    }

    mcp.registerTool(
        'find_member',
        {
            title: 'Find a member',
            description:
                'Finds members by what staff typed: a name or part of one, an email address, a phone number or a card id. Returns each match with member id, name, home site and year joined. Former members are left out.',
            inputSchema: z.object({ text: z.string().describe('What staff typed about the member') }),
            annotations: { readOnlyHint: true },
        },
        ({ text }) => {
            // The intent box's own lookup: name, home site and year joined are all a model is sent about a member.
            const { total, candidates } = membersRepo.lookUpMembers(scope, text);
            const found = { total, members: candidates };
            const summary =
                total === 0
                    ? 'No member matches.'
                    : candidates.length === 0
                      ? `${total} members match. Ask for more of the name.`
                      : JSON.stringify(found);
            return { content: [{ type: 'text', text: summary }], structuredContent: found };
        },
    );

    mcp.registerTool(
        'show_member',
        {
            title: 'Member',
            description: "One member by id: name, home site and year joined. Nothing for a former member or another gym's.",
            inputSchema: z.object({ memberId }),
            annotations: { readOnlyHint: true },
        },
        ({ memberId: id }) => {
            const candidate = membersRepo.memberCandidate(scope, id);
            const members = candidate === null ? [] : [{ name: candidate.name, homeSite: candidate.siteName, joined: candidate.joinedYear }];
            return {
                content: [{ type: 'text', text: candidate === null ? `No current member with id ${id}.` : JSON.stringify({ members }) }],
                structuredContent: { members },
            };
        },
    );

    mcp.registerTool(
        'show_subscription',
        {
            title: 'Subscription',
            description:
                "A member's current subscription: plan, price, status (pending, active, frozen, cancelling or ended) and the days that matter: started, binding until, and either the notice period with the last day if notice were given today, or, once notice is given, when it ends.",
            inputSchema: z.object({ memberId }),
            annotations: { readOnlyHint: true },
        },
        ({ memberId: id }) => {
            const row = membersRepo.getMember(scope, id) === null ? null : subscriptionsRepo.currentSubscription(scope, id);
            if (row === null) {
                return { content: [{ type: 'text', text: `No subscription for member ${id}.` }], structuredContent: { subscriptions: [] } };
            }
            const subscription = subscriptionsRepo.toRecord(row);
            const plan = subscriptionsRepo.getPlan(scope, subscription.planId);
            // The site's day, pinned to the seeded date locally: the same "today" the pages use.
            const today = clock().today(timezone);
            // What giving notice today would mean, worked out as the cancel action works it out.
            const settings = tenantsRepo.getSettings(scope);
            const ifNoticeToday = planCancellation({
                requestedOn: today,
                bindingUntil: subscription.bindingUntil,
                rules: { noticePeriodDays: settings.noticePeriodDays, billToEndOfPeriod: settings.billToEndOfPeriod },
            });
            const subscriptions = [
                {
                    plan: plan?.name ?? 'Unknown plan',
                    price: plan === null ? '' : `${amount(plan.priceMinor, plan.currency, tenant.locale)} / ${plan.interval}`,
                    status: effectiveStatus(subscription, subscriptionsRepo.freezeRecords(scope, subscription.id), today),
                    started: subscription.startedOn,
                    bindingUntil: subscription.bindingUntil ?? 'No binding',
                    ...(subscription.cancelledOn === null
                        ? { noticePeriod: `${settings.noticePeriodDays} days`, lastDayIfNoticeToday: ifNoticeToday.endsOn }
                        : { noticeGiven: subscription.cancelledOn, noticeEnds: subscription.noticeEndsOn ?? '', lastDay: subscription.endsOn ?? '' }),
                },
            ];
            return { content: [{ type: 'text', text: JSON.stringify({ subscriptions }) }], structuredContent: { subscriptions } };
        },
    );

    skills.attach(mcp);
    return mcp;
}

const port = portFrom(3402);
await serveMcp({ port, factory: build });
process.stdout.write(`Beefcake (${tenant.name}): http://127.0.0.1:${port}/mcp\n`);
