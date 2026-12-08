// The Beefcake MCP hub, as a spike (BCPRO-160): one MCP endpoint in front of
// the systems underneath. It republishes each system's tools and skills, turns
// the Beefcake member id into the system's own id on the way down, serves one
// view of its own that combines them, and shows what is connected on a page.
//
// Not here yet: sign-in (it answers on loopback only) and masking of personal
// data beyond what each system chooses to return.

import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';

import { Client, StreamableHTTPClientTransport, type CallToolResult, type Tool } from '@modelcontextprotocol/client';
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { fromJsonSchema, McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { SkillsExtension, type SkillReadResult, type SkillSource } from '@modelcontextprotocol/server/ext/skills';
import { z } from 'zod';

import { escapeHtml, pageShell, skillPage } from './pages.mts';
import { portFrom, serveMcp } from './serve.mts';

// ---------------------------------------------------------------------------
// Configuration

interface UpstreamConfig {
    /** Prefix of its tools (`sats_…`) and of its skills (`skill://sats/…`). Lower case, no underscore. */
    name: string;
    /** What staff call the system. */
    title: string;
    url: string;
    /**
     * The tool parameter that holds the system's id for a member. `native` is
     * Beefcake itself: the id is the Beefcake member id, so nothing is looked up.
     */
    identity?: { param: string; native?: boolean };
}

type IdMap = Record<string, Record<string, string>>;

const here = (path: string): string => fileURLToPath(new URL(`../${path}`, import.meta.url));
const config = JSON.parse(await readFile(process.env.HUB_CONFIG ?? here('hub.config.json'), 'utf8')) as { upstreams: UpstreamConfig[] };
const idMap = JSON.parse(await readFile(process.env.HUB_ID_MAP ?? here('fixtures/id-map.json'), 'utf8')) as IdMap;

for (const upstream of config.upstreams) {
    if (!/^[a-z][a-z0-9]*$/.test(upstream.name)) throw new Error(`Upstream name must be lower-case letters and digits: ${upstream.name}`);
    // A container reaches its neighbours by another address than the config file's.
    upstream.url = process.env[`HUB_UPSTREAM_${upstream.name.toUpperCase()}_URL`] ?? upstream.url;
}

// ---------------------------------------------------------------------------
// The systems underneath

interface Upstream {
    config: UpstreamConfig;
    client?: Client;
    skills?: SkillsClient;
    tools: Tool[];
    skillUris: string[];
    /** Why it is not answering; `undefined` while it is. */
    error?: string;
    checkedAt?: Date;
}

const upstreams: Upstream[] = config.upstreams.map((upstreamConfig) => ({ config: upstreamConfig, tools: [], skillUris: [] }));

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Connects where needed and reads what each system offers. A system that fails is marked, never thrown. */
async function refresh(): Promise<void> {
    await Promise.all(
        upstreams.map(async (upstream) => {
            try {
                if (upstream.client === undefined) {
                    const client = new Client({ name: 'beefcake-mcp-hub', version: '0.0.0' });
                    await client.connect(new StreamableHTTPClientTransport(new URL(upstream.config.url)));
                    upstream.client = client;
                    upstream.skills = new SkillsClient(client, { skipInvalid: true });
                }
                upstream.tools = (await upstream.client.listTools()).tools;
                upstream.skillUris = upstream.skills?.supported === true ? (await upstream.skills.list()).skills.map((skill) => skill.uri) : [];
                upstream.error = undefined;
            } catch (error) {
                const wasUp = upstream.error === undefined;
                upstream.error = reason(error);
                upstream.tools = [];
                upstream.skillUris = [];
                await upstream.client?.close().catch(() => undefined);
                upstream.client = undefined;
                upstream.skills = undefined;
                if (wasUp) process.stderr.write(`${upstream.config.title} is not answering: ${upstream.error}\n`);
            }
            upstream.checkedAt = new Date();
        }),
    );
}

// ---------------------------------------------------------------------------
// The call log: which tool, which system, how it went. Never the arguments.

interface CallRecord {
    at: Date;
    tool: string;
    system: string;
    ms: number;
    outcome: 'ok' | 'error' | 'not linked';
}

const calls: CallRecord[] = [];
function record(call: CallRecord): void {
    calls.unshift(call);
    calls.length = Math.min(calls.length, 50);
}

// ---------------------------------------------------------------------------
// Identity: agents speak Beefcake member ids, each system its own

const MEMBER_ID = { type: 'string', description: 'Beefcake member id, for example mem_0000001' } as const;

type JsonSchema = { properties?: Record<string, unknown>; required?: string[] } & Record<string, unknown>;

const takesIdentity = (upstream: Upstream, tool: Tool): boolean =>
    upstream.config.identity !== undefined && upstream.config.identity.param in (tool.inputSchema.properties ?? {});

/** The tool's input as the hub offers it: the system's own id parameter replaced by `memberId`. */
function hubInputSchema(upstream: Upstream, tool: Tool): JsonSchema {
    const schema = tool.inputSchema as JsonSchema;
    const param = upstream.config.identity?.param;
    if (param === undefined || !takesIdentity(upstream, tool)) return schema;
    const { [param]: _own, ...rest } = schema.properties ?? {};
    return { ...schema, properties: { ...rest, memberId: MEMBER_ID }, required: [...(schema.required ?? []).filter((name) => name !== param), 'memberId'] };
}

type Outcome = { result: CallToolResult; linked: boolean };

/** Calls one of a system's tools with hub-side arguments. Failures come back as tool errors, so the model can say what is missing. */
async function callUpstream(upstream: Upstream, tool: Tool, args: Record<string, unknown>): Promise<Outcome> {
    const started = Date.now();
    const done = (outcome: CallRecord['outcome'], result: CallToolResult): Outcome => {
        record({ at: new Date(), tool: tool.name, system: upstream.config.title, ms: Date.now() - started, outcome });
        return { result, linked: outcome !== 'not linked' };
    };
    const title = upstream.config.title;

    let forwarded = args;
    const param = upstream.config.identity?.param;
    if (param !== undefined && takesIdentity(upstream, tool)) {
        const { memberId, ...rest } = args;
        const linkedId = (id: string): string | undefined => (upstream.config.identity?.native === true ? id : idMap[id]?.[upstream.config.name]);
        const own = typeof memberId === 'string' ? linkedId(memberId) : undefined;
        if (own === undefined) {
            const text = `No ${title} customer is linked to member ${String(memberId)}, so there is nothing in ${title} for them.`;
            return done('not linked', { content: [{ type: 'text', text }] });
        }
        forwarded = { ...rest, [param]: own };
    }

    if (upstream.client === undefined) {
        return done('error', { content: [{ type: 'text', text: `${title} is not answering right now.` }], isError: true });
    }
    try {
        const result = await upstream.client.callTool({ name: tool.name, arguments: forwarded });
        return done(result.isError === true ? 'error' : 'ok', result);
    } catch (error) {
        // Marked at once, so the page and the overview say so before the next check finds out.
        upstream.error = reason(error);
        void refresh();
        return done('error', { content: [{ type: 'text', text: `${title} did not answer: ${upstream.error}` }], isError: true });
    }
}

// ---------------------------------------------------------------------------
// Skills: every system's catalogue under one endpoint

/** The system a skill URI belongs to: `skill://sats/…` is Sats'. Systems publish under their own name, so nothing is rewritten. */
function ownerOf(uri: string): Upstream | undefined {
    let name: string;
    try {
        name = new URL(uri).hostname;
    } catch {
        return undefined;
    }
    return upstreams.find((upstream) => upstream.config.name === name && upstream.skills !== undefined);
}

const skillSource: SkillSource = {
    async list() {
        const pages = await Promise.all(
            upstreams.map(async (upstream) => {
                if (upstream.skills?.supported !== true) return [];
                // One system failing leaves the others' skills listed.
                return upstream.skills.list().then(
                    (listing) => listing.skills.filter((skill) => ownerOf(skill.uri) === upstream),
                    () => [],
                );
            }),
        );
        return { skills: pages.flat() };
    },
    async get(uri) {
        const owner = ownerOf(uri);
        if (owner?.skills === undefined) return undefined;
        return owner.skills.get(uri).then(
            ({ skill }) => skill,
            () => undefined,
        );
    },
    async read(uri): Promise<SkillReadResult | undefined> {
        const owner = ownerOf(uri);
        if (owner?.client === undefined) return undefined;
        const content = await owner.client.readResource({ uri }).then(
            (result) => result.contents[0],
            () => undefined,
        );
        if (content === undefined) return undefined;
        // Passed on byte for byte: the host checks them against the digest in the system's own entry.
        if ('text' in content) return { text: content.text, mimeType: content.mimeType };
        return { bytes: Buffer.from(content.blob, 'base64'), mimeType: content.mimeType };
    },
};

const skills = new SkillsExtension({ source: skillSource });

// ---------------------------------------------------------------------------
// The hub's own view: what every system says about one member

const VIEW_URI = 'ui://hub/member-overview.html';
/** Whom the page's preview shows unless told otherwise: the first member with a link to an add-on. */
const PREVIEW_MEMBER = Object.keys(idMap)[0] ?? '';

/** The view as one self-contained document: a host renders it in a sandbox that loads nothing from elsewhere. */
async function buildView(): Promise<string> {
    const sdk = await readFile(here('node_modules/@modelcontextprotocol/ext-apps/dist/src/app-with-deps.js'), 'utf8');
    const local = /(?:\{|,)\s*([\w$]+) as App\s*(?:,|\})/.exec(sdk)?.[1];
    if (local === undefined) throw new Error('The MCP Apps bundle no longer exports App the way the view expects.');
    // The bundle's own exports go, since an inline script has no importer; `</script` inside it would end the element.
    const inline = `${sdk.replace(/export\s*\{[^}]*\}\s*;?\s*$/, '')}\nconst __App = ${local};`.replaceAll('</script', '<\\/script');
    const template = await readFile(here('views/member-overview.html'), 'utf8');
    return template.replace('/*__SDK__*/', () => inline);
}

const viewHtml = await buildView();

/** Something staff can do by a button in the view. */
interface OverviewAction {
    /** The hub's name for the tool the button calls. */
    tool: string;
    system: string;
    label: string;
    description: string;
    /** What the tool needs besides the member. On a row, that is the row's identifier. */
    params: string[];
    /** Takes something away: the confirm button is the danger one. */
    destructive: boolean;
}

/** A change the chat has filled in for staff: shown first in the view, done only when staff press its button. */
interface OverviewProposal {
    action: OverviewAction;
    args: Record<string, unknown>;
}

interface OverviewTable {
    name: string;
    /** In the order the system gave them: a host may reorder an object's keys, never a list. */
    columns: string[];
    rows: Record<string, unknown>[];
    actions: OverviewAction[];
}

interface OverviewSource {
    system: string;
    what: string;
    linked: boolean;
    tables: OverviewTable[];
}

/**
 * A card a system filled in: a task with a control per field, what it would do
 * or why it cannot be done. The shape is the site's intent card; `tool` is the
 * hub's tool that fills it in again when staff change a field in the view.
 */
type OverviewCard = Record<string, unknown> & { tool: string; system: string };

interface Overview {
    /** Left out for a card about no one member, such as a setting. */
    memberId?: string;
    /** The member's name, from Beefcake. */
    name?: string;
    sources: OverviewSource[];
    unavailable: string[];
    proposal?: OverviewProposal;
    card?: OverviewCard;
}

/** A system marks a tool whose answer is a card. It reads; it is not a part of the member overview. */
const isCard = (tool: Tool): boolean => (tool._meta as { card?: unknown } | undefined)?.card === true;
const isReadOnly = (tool: Tool): boolean => tool.annotations?.readOnlyHint === true;
const hubName = (upstream: Upstream, tool: Tool): string => `${upstream.config.name}_${tool.name}`;
const isRow = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function actionOf(upstream: Upstream, tool: Tool): OverviewAction {
    const identity = upstream.config.identity?.param;
    return {
        tool: hubName(upstream, tool),
        system: upstream.config.title,
        label: tool.title ?? tool.name,
        description: tool.description ?? '',
        params: ((tool.inputSchema as JsonSchema).required ?? []).filter((name) => name !== identity),
        destructive: tool.annotations?.destructiveHint === true,
    };
}

/** A system's tools that change something about a member, as buttons. */
const actionsOf = (upstream: Upstream): OverviewAction[] =>
    upstream.tools.filter((tool) => !isReadOnly(tool) && takesIdentity(upstream, tool)).map((tool) => actionOf(upstream, tool));

/**
 * Every list of rows in a tool's answer, with the buttons that act on one of its rows: the tools
 * that need nothing besides the member and the row's identifier, its first column. (Cancel booking
 * needs `bookingNo`. Book session needs a time: bookings have one, but that is not which booking.)
 */
function tablesOf(structured: unknown, actions: OverviewAction[]): OverviewTable[] {
    if (!isRow(structured)) return [];
    return Object.entries(structured).flatMap(([name, value]) => {
        if (!Array.isArray(value) || !value.every(isRow)) return [];
        const columns = [...new Set(value.flatMap((row) => Object.keys(row)))];
        return [{ name, columns, rows: value, actions: actions.filter((action) => action.params.length === 1 && action.params[0] === columns[0]) }];
    });
}

async function memberOverview(memberId: string): Promise<Overview> {
    const sources: OverviewSource[] = [];
    let name: string | undefined;
    // A part that could not be read is named: an empty overview must mean the member has nothing.
    const unavailable = new Set<string>();
    for (const upstream of upstreams) {
        const actions = actionsOf(upstream);
        // Every read-only tool about a member: a new system shows up here without a change to the hub.
        const about = upstream.tools.filter((tool) => takesIdentity(upstream, tool) && isReadOnly(tool) && !isCard(tool));
        for (const tool of about) {
            const { result, linked } = await callUpstream(upstream, tool, { memberId });
            const what = tool.title ?? tool.name;
            if (!linked) sources.push({ system: upstream.config.title, what, linked: false, tables: [] });
            else if (result.isError === true) unavailable.add(upstream.config.title);
            else {
                const tables = tablesOf(result.structuredContent, actions);
                sources.push({ system: upstream.config.title, what, linked: true, tables });
                const named = upstream.config.identity?.native === true ? tables.flatMap((table) => table.rows).find((row) => typeof row.name === 'string') : undefined;
                if (typeof named?.name === 'string') name ??= named.name;
            }
        }
        if (upstream.error !== undefined) unavailable.add(upstream.config.title);
    }
    return { memberId, ...(name === undefined ? {} : { name }), sources, unavailable: [...unavailable] };
}

/**
 * The overview as the model reads it: the facts, and what its own part is. The
 * view's wiring (which tool a button calls) is left out, since a model that
 * sees a tool name offers to call it.
 */
function forModel(overview: Overview): string {
    const parts = overview.sources.map((source) => ({
        system: source.system,
        what: source.what,
        ...(source.linked ? Object.fromEntries(source.tables.map((table) => [table.name, table.rows])) : { linked: false }),
    }));
    const prepared = overview.proposal;
    return JSON.stringify({
        memberId: overview.memberId,
        ...(overview.name === undefined ? {} : { name: overview.name }),
        parts,
        unavailable: overview.unavailable,
        ...(prepared === undefined
            ? {}
            : { prepared: `"${prepared.action.label}" in ${prepared.action.system} is filled in at the top of the view with ${JSON.stringify(prepared.args)}. It is NOT done: staff press "${prepared.action.label}" there, or "Not now".` }),
        note: 'Staff see this as a view. You cannot change anything yourself: to set a change up for staff to confirm in the view, call the matching prepare_ tool.',
    });
}

const textOf = (result: CallToolResult): string => result.content.map((part) => (part.type === 'text' ? part.text : '')).join(' ');

/**
 * A system's card, filled in with what the chat or the view gave, on top of the
 * member's overview when it is about a member. Nothing is changed by it.
 */
async function preparedCard(upstream: Upstream, tool: Tool, args: Record<string, unknown>): Promise<CallToolResult> {
    const { result } = await callUpstream(upstream, tool, args);
    const card = (result.structuredContent as { card?: Record<string, unknown> } | undefined)?.card;
    if (result.isError === true || card === undefined) return result;
    const about: Overview = typeof args.memberId === 'string' ? await memberOverview(args.memberId) : { sources: [], unavailable: [] };
    const overview: Overview = { ...about, card: { ...card, tool: `prepare_${hubName(upstream, tool)}`, system: upstream.config.title } };
    const note = `Staff see this as a card in a view, with every field there to change. It is NOT done, and it cannot be confirmed from the chat yet: ${upstream.config.title}'s own Confirm is not connected here.`;
    return { content: [{ type: 'text', text: `${textOf(result)} ${note}` }], structuredContent: { ...overview } };
}

// ---------------------------------------------------------------------------
// The MCP server the hub is, built per request from what is connected now

function build(): McpServer {
    const mcp = new McpServer({ name: 'beefcake-hub', version: '0.0.0' });

    for (const upstream of upstreams) {
        for (const tool of upstream.tools) {
            const config = {
                title: tool.title,
                description: `In ${upstream.config.title}: ${tool.description ?? tool.name}`,
                inputSchema: fromJsonSchema<Record<string, unknown>>(hubInputSchema(upstream, tool) as Parameters<typeof fromJsonSchema>[0]),
                annotations: tool.annotations,
            };
            const run = async (args: Record<string, unknown>): Promise<CallToolResult> => (await callUpstream(upstream, tool, args)).result;
            // A card is prepared like any change: the model fills it in, the view shows it, staff decide.
            // The view calls the same tool again when staff change a field.
            if (isCard(tool)) {
                registerAppTool(
                    mcp,
                    `prepare_${hubName(upstream, tool)}`,
                    { ...config, title: `Prepare: ${tool.title ?? tool.name}`, _meta: { ui: { resourceUri: VIEW_URI } } },
                    (args: Record<string, unknown>) => preparedCard(upstream, tool, args),
                );
            } else if (isReadOnly(tool)) mcp.registerTool(hubName(upstream, tool), config, run);
            // A tool that changes something is offered to the view only: staff press the button and
            // confirm there. It is not among the tools the model is given.
            else {
                registerAppTool(mcp, hubName(upstream, tool), { ...config, _meta: { ui: { resourceUri: VIEW_URI, visibility: ['app'] } } }, run);
                if (!takesIdentity(upstream, tool)) continue;
                // What the model gets in its place: it fills the change in, and the overview opens with it
                // for staff to confirm. As the intent box works: typed words to a filled-in card, never to a write.
                const action = actionOf(upstream, tool);
                registerAppTool(
                    mcp,
                    `prepare_${action.tool}`,
                    {
                        title: `Prepare: ${action.label}`,
                        description: `Prepares "${action.label}" in ${upstream.config.title} for staff to confirm. ${action.description} Changes nothing by itself: the member overview opens with this filled in, and staff press the button there.`,
                        inputSchema: config.inputSchema,
                        annotations: { readOnlyHint: true },
                        _meta: { ui: { resourceUri: VIEW_URI } },
                    },
                    async (args: Record<string, unknown>) => {
                        const { memberId, ...rest } = args;
                        const overview: Overview = { ...(await memberOverview(String(memberId))), proposal: { action, args: rest } };
                        return { content: [{ type: 'text', text: forModel(overview) }], structuredContent: { ...overview } };
                    },
                );
            }
        }
    }

    registerAppTool(
        mcp,
        'member_overview',
        {
            title: 'Member overview',
            description:
                'Everything Beefcake and its add-ons hold about one member, shown as one view with each part marked with the system it comes from. Use when staff ask what a member has with us.',
            inputSchema: z.object({ memberId: z.string().describe(MEMBER_ID.description) }),
            annotations: { readOnlyHint: true },
            _meta: { ui: { resourceUri: VIEW_URI } },
        },
        async ({ memberId }) => {
            const overview = await memberOverview(memberId);
            return { content: [{ type: 'text', text: forModel(overview) }], structuredContent: { ...overview } };
        },
    );
    registerAppResource(mcp, 'Member overview', VIEW_URI, { description: 'One member across Beefcake and its add-ons.' }, () => ({
        contents: [{ uri: VIEW_URI, mimeType: RESOURCE_MIME_TYPE, text: viewHtml }],
    }));

    skills.attach(mcp);
    return mcp;
}

// ---------------------------------------------------------------------------
// The page: what is connected, what each system contributes, the latest calls

const stamp = (at: Date | undefined): string => (at === undefined ? 'never' : `${at.toISOString().slice(0, 19).replace('T', ' ')} UTC`);

function statusPage(): string {
    const cell = (text: string): string => `<td>${escapeHtml(text)}</td>`;
    const list = (items: string[], link?: (item: string) => string): string =>
        items.length === 0
            ? '<td class="muted">None</td>'
            : `<td>${items.map((item) => (link === undefined ? `<code>${escapeHtml(item)}</code>` : `<a href="${escapeHtml(link(item))}"><code>${escapeHtml(item)}</code></a>`)).join('<br>')}</td>`;
    const systems = upstreams
        .map(
            (upstream) =>
                `<tr>${cell(upstream.config.title)}${cell(upstream.error === undefined ? 'Connected' : `Not answering: ${upstream.error}`)}` +
                `<td>${upstream.tools.length === 0 ? '<span class="muted">None</span>' : upstream.tools.map((tool) => (isCard(tool) ? `<code>prepare_${escapeHtml(hubName(upstream, tool))}</code> <span class="badge">Card</span>` : `<code>${escapeHtml(hubName(upstream, tool))}</code>${isReadOnly(tool) ? '' : ' <span class="badge">View only</span>'}`)).join('<br>')}</td>` +
                `${list(upstream.skillUris, (uri) => `/preview/skill?uri=${encodeURIComponent(uri)}`)}${cell(stamp(upstream.checkedAt))}</tr>`,
        )
        .join('');
    const log = calls
        .map((call) => `<tr>${cell(stamp(call.at))}${cell(call.system)}${cell(call.tool)}${cell(call.outcome)}${cell(`${call.ms} ms`)}</tr>`)
        .join('');
    const view = `<td><a href="/preview/member-overview"><code>${escapeHtml(VIEW_URI)}</code></a></td>`;
    // A tool marked View only is pressed by staff in the view; the model gets the prepare_ tool that fills it in.
    const prepared = upstreams.flatMap(actionsOf).map((action) => `<tr><td><code>prepare_${escapeHtml(action.tool)}</code></td>${cell(`Fills in "${action.label}" in ${action.system} for staff to confirm`)}${view}</tr>`);
    const own = `<tr><td><code>member_overview</code></td>${cell('One member across every system')}${view}</tr>${prepared.join('')}`;
    const card = (title: string, content: string): string => `<section class="card"><header><h2 class="label">${title}</h2></header>${content}</section>`;
    const table = (head: string[], rows: string): string =>
        `<div class="flush"><table><thead><tr>${head.map((name) => `<th>${name}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
    return pageShell(
        'Beefcake MCP hub',
        `<h1>One endpoint for Beefcake and its add-ons</h1>
<p class="muted">The endpoint is <code>/mcp</code>. Spike for BCPRO-160: no sign-in, loopback only. A skill or a view opens as a chat gets it.</p>
${card('Systems', table(['System', 'State', 'Tools', 'Skills', 'Last checked'], systems))}
${card("The hub's own", table(['Tool', 'What it does', 'View'], own))}
${card('Latest calls', log === '' ? '<div class="body muted">No calls yet.</div>' : table(['When', 'System', 'Tool', 'Outcome', 'Took'], log))}`,
    );
}

/** One skill as a chat gets it, read through the hub from the system that publishes it. `undefined` for a URI no connected system lists. */
async function previewSkill(uri: string): Promise<string | undefined> {
    const owner = ownerOf(uri);
    // Only what the page itself lists: the route is not a way to read any resource of a system.
    if (owner?.skills === undefined || owner.client === undefined || !owner.skillUris.includes(uri)) return undefined;
    const { skill } = await owner.skills.get(uri);
    const manifest = await owner.skills.read(skill);
    const frontmatter = skill.frontmatter as Record<string, unknown>;
    const text = (value: unknown): string => (typeof value === 'string' ? value : '');
    return skillPage({
        system: owner.config.title,
        uri,
        name: text(frontmatter.name) || uri,
        description: text(frontmatter.description),
        files: Array.isArray(skill.resources) ? skill.resources.map((file) => ({ uri: file.uri, size: file.size })) : [{ uri }],
        body: manifest.body ?? manifest.text ?? '',
    });
}

/** The view as a plain page, fed one member's overview: how it looks without a chat around it. Its buttons change nothing. */
async function previewPage(query: URLSearchParams): Promise<string> {
    // `?card=<prepare tool>&<parameter>=<value>` shows a system's card as the chat would have filled it in.
    const cardOf = upstreams.flatMap((upstream) => upstream.tools.map((tool) => ({ upstream, tool }))).find(({ upstream, tool }) => isCard(tool) && `prepare_${hubName(upstream, tool)}` === query.get('card'));
    const cardArgs = Object.fromEntries([...query].filter(([name]) => name !== 'card'));
    const withCard = cardOf === undefined ? undefined : ((await preparedCard(cardOf.upstream, cardOf.tool, cardArgs)).structuredContent as Overview | undefined);
    const overviewOf: Overview = withCard ?? (await memberOverview(query.get('memberId') ?? PREVIEW_MEMBER));
    // `?propose=<tool>&<parameter>=<value>` shows it as the chat would have filled it in.
    const proposed = upstreams.flatMap(actionsOf).find((action) => action.tool === query.get('propose'));
    if (proposed !== undefined) {
        overviewOf.proposal = { action: proposed, args: Object.fromEntries([...query].filter(([name]) => name !== 'memberId' && name !== 'propose')) };
    }
    // `<` is escaped so that no value can end the script element it is written into.
    const overview = JSON.stringify(overviewOf).replaceAll('<', '\\u003c');
    return viewHtml.replace('<script type="module">', () => `<script>window.__PREVIEW__ = ${overview};</script>\n<script type="module">`);
}

async function page(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method !== 'GET') return false;
    const html =
        url.pathname === '/'
            ? statusPage()
            : url.pathname === '/preview/member-overview'
              ? await previewPage(url.searchParams)
              : url.pathname === '/preview/skill'
                ? await previewSkill(url.searchParams.get('uri') ?? '')
                : undefined;
    if (html === undefined) return false;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(html);
    return true;
}

// ---------------------------------------------------------------------------

await refresh();
// A system that was down at start, or went down since, is picked up again here.
const checking = setInterval(() => void refresh(), 15_000);

const port = portFrom(3400);
const where = `http://127.0.0.1:${port}/ (page), http://127.0.0.1:${port}/mcp (endpoint)`;

if (process.argv.includes('--stdio')) {
    // Started by a desktop chat app, which speaks MCP over this process's stdin
    // and stdout: nothing else may be written to stdout. The page is still
    // served, unless another hub already has the port.
    //
    // One server is built for the whole connection, so the tools are those of
    // the systems that answered at start; restart the hub in the app after
    // starting a system late.
    await serveMcp({ port, factory: build, page }).then(
        () => process.stderr.write(`Beefcake MCP hub on stdio; ${where}\n`),
        (error: unknown) => process.stderr.write(`Beefcake MCP hub on stdio; no page, port ${port} is taken (${reason(error)})\n`),
    );
    serveStdio(build, { onerror: (error) => process.stderr.write(`stdio: ${error.message}\n`) });
    // The app closes stdin when it is done with the hub.
    process.stdin.on('close', () => process.exit(0));
} else {
    checking.unref();
    await serveMcp({ port, factory: build, page });
    process.stdout.write(`Beefcake MCP hub: ${where}\n`);
}
