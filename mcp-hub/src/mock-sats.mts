// A stand-in for Sats, an acquired gym system in harvest mode (BCPRO-160).
// What a thin read-only adapter over the old application would be: two tools
// over its own data, keyed by its own customer number, and one skill saying
// what the data means. It knows nothing about Beefcake.

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { McpServer } from '@modelcontextprotocol/server';
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';
import { z } from 'zod';

import { portFrom, serveMcp } from './serve.mts';

interface PtCard {
    cardNo: string;
    size: number;
    left: number;
    validTo: string;
    trainer: string;
}

interface PtBooking {
    at: string;
    trainer: string;
    site: string;
    cardNo: string;
}

interface SatsData {
    customers: Record<string, { cards: PtCard[]; bookings: PtBooking[] }>;
}

const root = fileURLToPath(new URL('../systems/sats/', import.meta.url));
const data = JSON.parse(await readFile(`${root}data.json`, 'utf8')) as SatsData;

// `prefix` puts every skill under skill://sats/…, so a hub in front can tell
// whose skill a URI is without rewriting it (a rewritten URI would no longer
// match the digests the entry publishes).
const skills = await loadSkills(`${root}skills`, { prefix: 'sats', strict: true });

const customerNo = z.string().describe('Sats customer number, for example S-20417');

function build(): McpServer {
    const mcp = new McpServer({ name: 'sats', version: '0.0.0' });

    mcp.registerTool(
        'list_pt_cards',
        {
            title: 'List personal-training cards',
            description: "A customer's personal-training session cards: size, sessions left and last valid day.",
            inputSchema: z.object({ customerNo }),
            annotations: { readOnlyHint: true },
        },
        ({ customerNo: no }) => {
            const cards = data.customers[no]?.cards ?? [];
            return { content: [{ type: 'text', text: JSON.stringify({ cards }) }], structuredContent: { cards } };
        },
    );

    mcp.registerTool(
        'list_pt_bookings',
        {
            title: 'List personal-training bookings',
            description: "A customer's booked personal-training sessions, each with trainer, site and the card it draws from.",
            inputSchema: z.object({ customerNo }),
            annotations: { readOnlyHint: true },
        },
        ({ customerNo: no }) => {
            const bookings = data.customers[no]?.bookings ?? [];
            return { content: [{ type: 'text', text: JSON.stringify({ bookings }) }], structuredContent: { bookings } };
        },
    );

    skills.attach(mcp);
    return mcp;
}

const port = portFrom(3401);
await serveMcp({ port, factory: build });
process.stdout.write(`mock Sats: http://127.0.0.1:${port}/mcp\n`);
