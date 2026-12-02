// Beefcake as a system under the hub (BCPRO-160): three read-only tools and
// one skill. Every read goes through the site's own repositories with a
// TenantScope, exactly as a page does; nothing here queries a table itself.
//
// Run from the repository root, so `@/` and `data/beefcake.db` resolve as they
// do for the site: `npm run system:beefcake` in mcp-hub does that.
//
// Spike shortcut: there is no sign-in yet, so the process is bound to one
// tenant by BEEFCAKE_TENANT. In the product these tools belong in the site,
// running as the signed-in staff user.

import { fileURLToPath } from 'node:url';

import { McpServer } from '@modelcontextprotocol/server';
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';
import { z } from 'zod';

import * as membersRepo from '../../src/db/repositories/members.ts';
import { tenantScope } from '../../src/db/repositories/scope.ts';
import * as subscriptionsRepo from '../../src/db/repositories/subscriptions.ts';
import * as tenantsRepo from '../../src/db/repositories/tenants.ts';
import { planCancellation } from '../../src/domain/cancellation.ts';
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

function build(): McpServer {
    const mcp = new McpServer({ name: 'beefcake', version: '0.0.0' });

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
