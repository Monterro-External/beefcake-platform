// End-to-end check of the spike, as a chat host would see it: connects to the
// hub as an MCP client and asserts on tools, the id mapping, skills and the
// view. Needs the mock add-on and the hub running. Exits 1 on the first failure.
//
//   npm run check                       # against http://127.0.0.1:3400/mcp
//   npm run check -- http://host/mcp    # against another hub

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills';

const url = process.argv[2] ?? 'http://127.0.0.1:3400/mcp';
const UI_MIME = 'text/html;profile=mcp-app';

let failures = 0;
function check(what: string, ok: boolean, detail = ''): void {
    if (!ok) failures += 1;
    process.stdout.write(`${ok ? 'ok  ' : 'FAIL'}  ${what}${detail === '' ? '' : `  (${detail})`}\n`);
}

const client = new Client({ name: 'hub-check', version: '0.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(url)));

// Tools: the add-on's, prefixed, asking for a Beefcake member id.
const { tools } = await client.listTools();
const names = tools.map((tool) => tool.name).sort();
check('add-on tools are listed under the hub, prefixed', names.includes('sats_list_pt_cards') && names.includes('sats_list_pt_bookings'), names.join(', '));

const cards = tools.find((tool) => tool.name === 'sats_list_pt_cards');
const properties = Object.keys((cards?.inputSchema.properties ?? {}) as Record<string, unknown>);
check('the tool takes a Beefcake member id, not the add-on\'s own id', properties.includes('memberId') && !properties.includes('customerNo'), properties.join(', '));

// The id mapping: a Beefcake id in, the add-on's data out.
const linked = await client.callTool({ name: 'sats_list_pt_cards', arguments: { memberId: 'mem_0000001' } });
const linkedCards = (linked.structuredContent as { cards?: { left: number }[] } | undefined)?.cards ?? [];
check('a linked member gets the add-on\'s data', linked.isError !== true && linkedCards[0]?.left === 6, JSON.stringify(linked.structuredContent));

const unlinked = await client.callTool({ name: 'sats_list_pt_cards', arguments: { memberId: 'mem_zzzzzzz' } });
const unlinkedText = unlinked.content.map((part) => (part.type === 'text' ? part.text : '')).join(' ');
check('a member with no link is an answer, not an error', unlinked.isError !== true && /no .*sats/i.test(unlinkedText), unlinkedText);

// Skills over MCP, through the hub.
const skills = new SkillsClient(client);
check('the hub declares the skills extension', skills.supported);
const listing = await skills.list();
const skill = listing.skills.find((entry) => entry.uri === 'skill://sats/pt-cards/SKILL.md');
check('the add-on\'s skill is listed under its own name', skill !== undefined, listing.skills.map((entry) => entry.uri).join(', '));
if (skill !== undefined) {
    const manifest = await skills.read(skill);
    check('the skill file is read and verified against its digest', manifest.verified && (manifest.body ?? '').includes('sats_list_pt_cards'));
}

// The hub's own view, combining what the systems underneath say about a member.
const overview = tools.find((tool) => tool.name === 'member_overview');
const viewUri = (overview?._meta as { ui?: { resourceUri?: string } } | undefined)?.ui?.resourceUri;
check('the overview tool points at a view', viewUri === 'ui://hub/member-overview.html', String(viewUri));
if (viewUri !== undefined) {
    const view = await client.readResource({ uri: viewUri });
    const content = view.contents[0];
    const html = content !== undefined && 'text' in content ? content.text : '';
    check('the view is served as an MCP App', content?.mimeType === UI_MIME && html.includes('<html'), `${content?.mimeType ?? 'no content'}, ${html.length} chars`);
}
const result = await client.callTool({ name: 'member_overview', arguments: { memberId: 'mem_0000001' } });
const sources = (result.structuredContent as { sources?: { system: string }[] } | undefined)?.sources ?? [];
check('the overview carries each system\'s part, marked with where it comes from', sources.some((source) => source.system === 'Sats'), JSON.stringify(sources.map((source) => source.system)));

await client.close();
process.stdout.write(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`);
process.exit(failures === 0 ? 0 : 1);
