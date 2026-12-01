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
import { SkillsExtension, type SkillReadResult, type SkillSource } from '@modelcontextprotocol/server/ext/skills';
import { z } from 'zod';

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

interface OverviewSource {
    system: string;
    what: string;
    linked: boolean;
    data?: unknown;
}

async function memberOverview(memberId: string): Promise<{ memberId: string; sources: OverviewSource[]; unavailable: string[] }> {
    const sources: OverviewSource[] = [];
    // A part that could not be read is named: an empty overview must mean the member has nothing.
    const unavailable = new Set<string>();
    for (const upstream of upstreams) {
        // Every read-only tool about a member: a new system shows up here without a change to the hub.
        const about = upstream.tools.filter((tool) => takesIdentity(upstream, tool) && tool.annotations?.readOnlyHint === true);
        for (const tool of about) {
            const { result, linked } = await callUpstream(upstream, tool, { memberId });
            const what = tool.title ?? tool.name;
            if (!linked) sources.push({ system: upstream.config.title, what, linked: false });
            else if (result.isError === true) unavailable.add(upstream.config.title);
            else sources.push({ system: upstream.config.title, what, linked: true, data: result.structuredContent ?? result.content });
        }
        if (upstream.error !== undefined) unavailable.add(upstream.config.title);
    }
    return { memberId, sources, unavailable: [...unavailable] };
}

// ---------------------------------------------------------------------------
// The MCP server the hub is, built per request from what is connected now

function build(): McpServer {
    const mcp = new McpServer({ name: 'beefcake-hub', version: '0.0.0' });

    for (const upstream of upstreams) {
        for (const tool of upstream.tools) {
            mcp.registerTool(
                `${upstream.config.name}_${tool.name}`,
                {
                    title: tool.title,
                    description: `In ${upstream.config.title}: ${tool.description ?? tool.name}`,
                    inputSchema: fromJsonSchema<Record<string, unknown>>(hubInputSchema(upstream, tool) as Parameters<typeof fromJsonSchema>[0]),
                    annotations: tool.annotations,
                },
                async (args) => (await callUpstream(upstream, tool, args)).result,
            );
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
            return { content: [{ type: 'text', text: JSON.stringify(overview) }], structuredContent: overview };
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

const escapeHtml = (text: string): string =>
    text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);

const stamp = (at: Date | undefined): string => (at === undefined ? 'never' : `${at.toISOString().slice(0, 19).replace('T', ' ')} UTC`);

function statusPage(): string {
    const cell = (text: string): string => `<td>${escapeHtml(text)}</td>`;
    const list = (items: string[]): string => (items.length === 0 ? '<td>none</td>' : `<td>${items.map((item) => `<code>${escapeHtml(item)}</code>`).join('<br>')}</td>`);
    const systems = upstreams
        .map(
            (upstream) =>
                `<tr>${cell(upstream.config.title)}${cell(upstream.error === undefined ? 'Connected' : `Not answering: ${upstream.error}`)}` +
                `${list(upstream.tools.map((tool) => `${upstream.config.name}_${tool.name}`))}${list(upstream.skillUris)}${cell(stamp(upstream.checkedAt))}</tr>`,
        )
        .join('');
    const log = calls
        .map((call) => `<tr>${cell(stamp(call.at))}${cell(call.system)}${cell(call.tool)}${cell(call.outcome)}${cell(`${call.ms} ms`)}</tr>`)
        .join('');
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Beefcake MCP hub</title>
<style>
  :root { color-scheme: light dark; font: 14px/1.5 system-ui, sans-serif; }
  body { margin: 0 auto; padding: 24px 16px; max-width: 960px; }
  h1 { font-size: 20px; } h2 { font-size: 16px; margin-top: 28px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; vertical-align: top; padding: 6px 16px 6px 0; border-bottom: 1px solid color-mix(in srgb, currentColor 15%, transparent); }
  code { font-size: 13px; }
  .wide { overflow-x: auto; }
</style></head><body>
<h1>Beefcake MCP hub</h1>
<p>One endpoint for Beefcake and its add-ons: <code>/mcp</code>. Spike for BCPRO-160: no sign-in, loopback only.</p>
<h2>Systems</h2>
<div class="wide"><table><thead><tr><th>System</th><th>State</th><th>Tools</th><th>Skills</th><th>Last checked</th></tr></thead><tbody>${systems}</tbody></table></div>
<h2>The hub's own</h2>
<div class="wide"><table><thead><tr><th>Tool</th><th>View</th></tr></thead><tbody><tr><td><code>member_overview</code></td><td><code>${escapeHtml(VIEW_URI)}</code></td></tr></tbody></table></div>
<h2>Latest calls</h2>
${log === '' ? '<p>No calls yet.</p>' : `<div class="wide"><table><thead><tr><th>When</th><th>System</th><th>Tool</th><th>Outcome</th><th>Took</th></tr></thead><tbody>${log}</tbody></table></div>`}
</body></html>`;
}

function page(req: IncomingMessage, res: ServerResponse): boolean {
    if (req.method !== 'GET' || new URL(req.url ?? '/', 'http://localhost').pathname !== '/') return false;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(statusPage());
    return true;
}

// ---------------------------------------------------------------------------

await refresh();
// A system that was down at start, or went down since, is picked up again here.
setInterval(() => void refresh(), 15_000).unref();

const port = portFrom(3400);
await serveMcp({ port, factory: build, page });
process.stdout.write(`Beefcake MCP hub: http://127.0.0.1:${port}/ (page), http://127.0.0.1:${port}/mcp (endpoint)\n`);
