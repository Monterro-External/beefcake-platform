// End-to-end check of the spike, as a chat host would see it: connects to the
// hub as an MCP client and asserts on tools, the id mapping, skills and the
// view. Needs Beefcake (on a small seed, `npm run db:reset -- --scale small`),
// the mock add-on and the hub running. Exits 1 when a check fails.
//
//   npm run check                       # against http://127.0.0.1:3400/mcp
//   npm run check -- http://host/mcp    # against another hub
//   npm run check -- stdio              # starts its own hub over stdio, as a desktop chat app does

import { Client, StreamableHTTPClientTransport, type CallToolResult } from '@modelcontextprotocol/client';
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath } from 'node:url';

const target = process.argv[2] ?? 'http://127.0.0.1:3400/mcp';
const local = (path: string): string => fileURLToPath(new URL(`../${path}`, import.meta.url));
// Over stdio: the same command a desktop app is configured with.
const transport =
    target === 'stdio'
        ? new StdioClientTransport({ command: process.execPath, args: [local('node_modules/tsx/dist/cli.mjs'), local('src/hub.mts'), '--stdio'] })
        : new StreamableHTTPClientTransport(new URL(target));
const UI_MIME = 'text/html;profile=mcp-app';

let failures = 0;
function check(what: string, ok: boolean, detail = ''): void {
    if (!ok) failures += 1;
    process.stdout.write(`${ok ? 'ok  ' : 'FAIL'}  ${what}${detail === '' ? '' : `  (${detail})`}\n`);
}

const client = new Client({ name: 'hub-check', version: '0.0.0' });
await client.connect(transport);

/** Calls a tool; a tool the hub does not have comes back as an error result, so the checks after it still report. */
async function call(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    return client.callTool({ name, arguments: args }).catch((error: unknown) => ({
        content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }],
        isError: true,
    }));
}

// Tools: every system's, prefixed with whose they are.
const { tools } = await client.listTools();
const names = tools.map((tool) => tool.name).sort();
const expected = ['beefcake_find_member', 'beefcake_show_subscription', 'sats_list_pt_cards', 'sats_list_pt_bookings'];
check('each system\'s tools are listed under the hub, prefixed', expected.every((name) => names.includes(name)), names.join(', '));

// Beefcake is where a member is found; the id it gives is the one every other system is asked by.
const found = await call('beefcake_find_member', { text: 'elin sandberg' });
const member = (found.structuredContent as { members?: { memberId: string; name: string }[] } | undefined)?.members?.[0];
check('a member is found in Beefcake by name', member?.name === 'Elin Sandberg', JSON.stringify(found.structuredContent));
const memberId = member?.memberId ?? 'mem_000009f';

const subscription = await call('beefcake_show_subscription', { memberId });
const current = (subscription.structuredContent as { subscriptions?: { plan: string; status: string; noticePeriod?: string; lastDayIfNoticeToday?: string }[] } | undefined)
    ?.subscriptions?.[0];
check('Beefcake answers with the member\'s subscription', current?.plan === 'Ett Gym' && current.status === 'active', JSON.stringify(subscription.structuredContent));
check(
    'it says what giving notice today would mean',
    /^\d+ days$/.test(current?.noticePeriod ?? '') && /^\d{4}-\d{2}-\d{2}$/.test(current?.lastDayIfNoticeToday ?? ''),
    `${current?.noticePeriod}, last day ${current?.lastDayIfNoticeToday}`,
);

const cards = tools.find((tool) => tool.name === 'sats_list_pt_cards');
const properties = Object.keys((cards?.inputSchema.properties ?? {}) as Record<string, unknown>);
check('the tool takes a Beefcake member id, not the add-on\'s own id', properties.includes('memberId') && !properties.includes('customerNo'), properties.join(', '));

// Tenant isolation holds through the hub: a real member of another gym is nobody here.
const foreign = 'mem_0000001';
const otherGym = await Promise.all([call('beefcake_show_member', { memberId: foreign }), call('beefcake_show_subscription', { memberId: foreign })]);
const leaked = otherGym.flatMap((answer) => Object.values((answer.structuredContent ?? {}) as Record<string, unknown[]>)).flat();
check('a member of another gym is not shown', otherGym.every((answer) => answer.isError !== true) && leaked.length === 0, JSON.stringify(leaked));

// The id mapping: a Beefcake id in, the add-on's data out.
const linked = await call('sats_list_pt_cards', { memberId });
const linkedCards = (linked.structuredContent as { cards?: { left: number; booked: number; freeToBook: number }[] } | undefined)?.cards ?? [];
const card = linkedCards[0];
check('a linked member gets the add-on\'s data', linked.isError !== true && card?.left === 6, JSON.stringify(linked.structuredContent));
check('a card says how many of its sessions are booked and how many are free', card !== undefined && card.booked + card.freeToBook === card.left, JSON.stringify(card));

const unlinked = await call('sats_list_pt_cards', { memberId: 'mem_zzzzzzz' });
const unlinkedText = unlinked.content.map((part) => (part.type === 'text' ? part.text : '')).join(' ');
check('a member with no link is an answer, not an error', unlinked.isError !== true && /no .*sats/i.test(unlinkedText), unlinkedText);

// Skills over MCP, through the hub.
const skills = new SkillsClient(client);
check('the hub declares the skills extension', skills.supported);
const listing = await skills.list();
const skill = listing.skills.find((entry) => entry.uri === 'skill://sats/pt-cards/SKILL.md');
check('each system\'s skill is listed under its own name', skill !== undefined && listing.skills.some((entry) => entry.uri === 'skill://beefcake/members/SKILL.md'), listing.skills.map((entry) => entry.uri).join(', '));
if (skill !== undefined) {
    const manifest = await skills.read(skill);
    check('the skill file is read and verified against its digest', manifest.verified && (manifest.body ?? '').includes('sats_list_pt_cards'));
}

// The hub's own view, combining what the systems underneath say about a member.
const overviewTool = tools.find((tool) => tool.name === 'member_overview');
const viewUri = (overviewTool?._meta as { ui?: { resourceUri?: string } } | undefined)?.ui?.resourceUri;
check('the overview tool points at a view', viewUri === 'ui://hub/member-overview.html', String(viewUri));
if (viewUri !== undefined) {
    const view = await client.readResource({ uri: viewUri });
    const content = view.contents[0];
    const html = content !== undefined && 'text' in content ? content.text : '';
    check('the view is served as an MCP App', content?.mimeType === UI_MIME && html.includes('<html'), `${content?.mimeType ?? 'no content'}, ${html.length} chars`);
}
const result = await call('member_overview', { memberId });
const overview = result.structuredContent as { sources?: { system: string; what: string }[]; unavailable?: string[] } | undefined;
const systems = new Set((overview?.sources ?? []).map((source) => source.system));
check('the overview combines Beefcake and the add-on, each part marked with where it comes from', systems.has('Beefcake') && systems.has('Sats') && overview?.unavailable?.length === 0, (overview?.sources ?? []).map((source) => `${source.system}: ${source.what}`).join('; '));

// A change goes through the view, never the model. The model gets a tool that fills the change
// in; the tool that makes it is marked for the view only; the overview offers what applies to a
// row as a button on it. Booked and cancelled again, so a run leaves the mock as it found it.
// (A second member, so the first one's bookings stay as they are for a demo.)
interface OverviewShape {
    sources?: { system: string; tables?: { name: string; rows: Record<string, unknown>[]; actions: { tool: string; params: string[] }[] }[] }[];
    proposal?: { action: { tool: string; label: string }; args: Record<string, unknown> };
}
const bookingsOf = async (id: string) => {
    const shape = (await call('member_overview', { memberId: id })).structuredContent as OverviewShape | undefined;
    return (shape?.sources ?? []).flatMap((source) => source.tables ?? []).find((table) => table.name === 'bookings');
};
const said = (result: CallToolResult): string => result.content.map((part) => (part.type === 'text' ? part.text : '')).join(' ');
const viewOnly = (name: string): boolean => {
    const meta = tools.find((tool) => tool.name === name)?._meta as { ui?: { visibility?: string[] } } | undefined;
    return JSON.stringify(meta?.ui?.visibility) === '["app"]';
};
check('a tool that changes something is offered to the view only', viewOnly('sats_book_pt_session') && viewOnly('sats_cancel_pt_booking'));
check('the model gets a tool that prepares the change instead', names.includes('prepare_sats_book_pt_session') && names.includes('prepare_sats_cancel_pt_booking'));

const other = 'mem_000009g';
const time = '2026-12-20T10:00:00+01:00';
const before = await bookingsOf(other);
const prepared = await call('prepare_sats_book_pt_session', { memberId: other, time });
const proposal = (prepared.structuredContent as OverviewShape | undefined)?.proposal;
const untouched = await bookingsOf(other);
check(
    'preparing fills it in for staff and changes nothing',
    proposal?.action.tool === 'sats_book_pt_session' && proposal.args.time === time && untouched?.rows.length === before?.rows.length,
    `${proposal?.action.label} ${JSON.stringify(proposal?.args)}`,
);

const pressed = await call('sats_book_pt_session', { memberId: other, ...proposal?.args });
const booked = await bookingsOf(other);
const row = booked?.rows.find((each) => each.time === time);
check('pressing the button books it, and the overview shows it', pressed.isError !== true && row !== undefined, said(pressed));
check('the overview offers Cancel booking, and only that, as a button on each booking', booked?.actions.map((action) => action.tool).join() === 'sats_cancel_pt_booking', JSON.stringify(booked?.actions.map((action) => action.tool)));

const cancelled = await call('sats_cancel_pt_booking', { memberId: other, bookingNo: row?.bookingNo });
const after = await bookingsOf(other);
check('pressing that cancels it, and the overview shows it', cancelled.isError !== true && after?.rows.every((each) => each.time !== time) === true, said(cancelled));

// Beefcake's own changes are the intent box's cards: the same fields, and the same words for what
// a card would do or why it cannot be done, since both come from the site's intent descriptions
// and previews. The chat fills a card in; nothing here can confirm one yet.
interface CardShape {
    name: string;
    area: string;
    fields: { id: string; state: string; value: string | null; valueLabel: string | null; options: { label: string }[] }[];
    consequence: string | null;
    comparison: { label: string; from: string; to: string } | null;
    refusal: string | null;
    confirm: Record<string, unknown> | null;
    tool: string;
}
const cardOf = async (name: string, args: Record<string, unknown>) => {
    const answer = await call(name, args);
    return { answer, card: (answer.structuredContent as { card?: CardShape } | undefined)?.card };
};
const cardTools = ['prepare_beefcake_freeze_subscription', 'prepare_beefcake_end_freeze', 'prepare_beefcake_register_member', 'prepare_beefcake_change_setting'];
check("the intent box's do and change intents are tools that prepare a card", cardTools.every((name) => names.includes(name)), names.filter((name) => name.startsWith('prepare_beefcake')).join(', '));

const freeze = await cardOf('prepare_beefcake_freeze_subscription', { memberId, months: 2, reason: 'Injury' });
const valueOf = (card: CardShape | undefined, id: string) => card?.fields.find((field) => field.id === id);
check(
    'a freeze card is filled in with the member, the length and the reason, and starts today',
    freeze.card?.name === 'Freeze a subscription' && valueOf(freeze.card, 'member')?.valueLabel === 'Elin Sandberg' && valueOf(freeze.card, 'months')?.value === '2' && valueOf(freeze.card, 'reason')?.value === 'injury' && /^\d{4}-\d{2}-\d{2}$/.test(valueOf(freeze.card, 'startsOn')?.value ?? ''),
    JSON.stringify(freeze.card?.fields.map((field) => [field.id, field.value])),
);
check('it says what Confirm would do, in the intent box\'s words', /Elin Sandberg/.test(freeze.card?.consequence ?? '') && freeze.card?.confirm !== null, String(freeze.card?.consequence ?? freeze.card?.refusal));
const stillActive = (await call('beefcake_show_subscription', { memberId })).structuredContent as { subscriptions?: { status: string }[] } | undefined;
check('filling a card in changes nothing', stillActive?.subscriptions?.[0]?.status === 'active', JSON.stringify(stillActive));
check('the card comes on top of the member\'s overview', ((freeze.answer.structuredContent as { sources?: unknown[] } | undefined)?.sources ?? []).length > 0);

const partly = await cardOf('prepare_beefcake_freeze_subscription', { memberId });
check('a card with a field missing says nothing about what it would do', partly.card?.consequence === null && partly.card.confirm === null && valueOf(partly.card, 'months')?.state === 'skeleton', JSON.stringify(partly.card?.fields.map((field) => [field.id, field.state])));

const tooLong = await cardOf('prepare_beefcake_freeze_subscription', { memberId, months: 12, reason: 'travel' });
check('a freeze over the gym\'s limit is refused with the reason, and has nothing to confirm', (tooLong.card?.refusal ?? '') !== '' && tooLong.card?.confirm === null, String(tooLong.card?.refusal));

const setting = await cardOf('prepare_beefcake_change_setting', { setting: 'Notice period', value: 60 });
check('a setting card shows the old value and the new one, and stands without a member', setting.card?.comparison?.to === '60 days' && (setting.answer.structuredContent as { memberId?: string } | undefined)?.memberId === undefined, JSON.stringify(setting.card?.comparison));

const taken = await cardOf('prepare_beefcake_register_member', { name: 'Sara Berg', email: 'not-an-email', site: 'Solna', plan: 'Alla Gym' });
check('a registration the site would refuse is refused in the card', (taken.card?.refusal ?? '') !== '', String(taken.card?.refusal ?? taken.card?.consequence));
check('a home site and a plan are chosen among the gym\'s own', (valueOf(taken.card, 'site')?.options.length ?? 0) > 0 && valueOf(taken.card, 'site')?.valueLabel === 'Solna' && valueOf(taken.card, 'plan')?.valueLabel === 'Alla Gym', JSON.stringify(valueOf(taken.card, 'site')));

const foreignCard = await cardOf('prepare_beefcake_freeze_subscription', { memberId: foreign, months: 1, reason: 'travel' });
check('a card is not filled in with a member of another gym', valueOf(foreignCard.card, 'member')?.state !== 'filled' && foreignCard.card?.confirm === null, JSON.stringify(valueOf(foreignCard.card, 'member')));

await client.close();
process.stdout.write(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`);
process.exit(failures === 0 ? 0 : 1);
