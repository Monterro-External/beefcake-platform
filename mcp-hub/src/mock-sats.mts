// A stand-in for Sats, an acquired gym system in harvest mode (BCPRO-160).
// What a thin adapter over the old application would be: two read-only tools
// over its own data, keyed by its own customer number, two small writes (book
// a session, cancel a booking) and one skill saying what the data means. It
// knows nothing about Beefcake. What is booked or cancelled lasts until the
// mock restarts.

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
    bookingNo: string;
    time: string;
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
            title: 'Personal-training cards',
            description:
                "A customer's personal-training session cards. `left` is sessions not yet held, booked ones included; `booked` of those are booked; `freeToBook` is the rest.",
            inputSchema: z.object({ customerNo }),
            annotations: { readOnlyHint: true },
        },
        ({ customerNo: no }) => {
            const customer = data.customers[no];
            // A session leaves `left` when it is held, not when it is booked: the counts say so outright.
            const cards = (customer?.cards ?? []).map((card) => {
                const booked = customer?.bookings.filter((booking) => booking.cardNo === card.cardNo).length ?? 0;
                return { cardNo: card.cardNo, size: card.size, left: card.left, booked, freeToBook: card.left - booked, validTo: card.validTo, trainer: card.trainer };
            });
            return { content: [{ type: 'text', text: JSON.stringify({ cards }) }], structuredContent: { cards } };
        },
    );

    mcp.registerTool(
        'list_pt_bookings',
        {
            title: 'Personal-training bookings',
            description: "A customer's booked personal-training sessions, each with trainer, site and the card it draws from.",
            inputSchema: z.object({ customerNo }),
            annotations: { readOnlyHint: true },
        },
        ({ customerNo: no }) => {
            const bookings = data.customers[no]?.bookings ?? [];
            return { content: [{ type: 'text', text: JSON.stringify({ bookings }) }], structuredContent: { bookings } };
        },
    );

    mcp.registerTool(
        'book_pt_session',
        {
            title: 'Book session',
            description: 'Books one personal-training session on a card with a session free to book. The session is drawn from the card when it is held.',
            inputSchema: z.object({
                customerNo,
                time: z.string().describe('Start of the session as local time with its offset, for example 2026-12-03T10:00:00+01:00'),
                trainer: z.string().optional().describe("The trainer's name. Left out: the trainer on the card."),
            }),
            annotations: { readOnlyHint: false, destructiveHint: false },
        },
        ({ customerNo: no, time, trainer }) => {
            const refuse = (text: string) => ({ content: [{ type: 'text' as const, text }], structuredContent: { booked: false }, isError: true });
            const customer = data.customers[no];
            if (customer === undefined) return refuse(`No customer ${no}.`);
            if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/.test(time)) return refuse('The time has to be a day and a time with an offset, like 2026-12-03T10:00:00+01:00.');
            const day = time.slice(0, 10);
            const sameTime = customer.bookings.find((booking) => booking.time.slice(0, 16) === time.slice(0, 16));
            if (sameTime !== undefined) return refuse(`Already booked then: ${sameTime.bookingNo} with ${sameTime.trainer}.`);
            const card = customer.cards.find(
                (candidate) => candidate.validTo >= day && candidate.left - customer.bookings.filter((booking) => booking.cardNo === candidate.cardNo).length > 0,
            );
            if (card === undefined) return refuse(`No card with a session free to book on ${day}.`);
            const numbers = Object.values(data.customers).flatMap((each) => each.bookings.map((booking) => Number(booking.bookingNo.slice(2))));
            const booking: PtBooking = {
                bookingNo: `B-${Math.max(5000, ...numbers) + 1}`,
                time,
                trainer: trainer ?? card.trainer,
                site: customer.bookings[0]?.site ?? 'Puls Träning City',
                cardNo: card.cardNo,
            };
            customer.bookings.push(booking);
            customer.bookings.sort((a, b) => a.time.localeCompare(b.time));
            const text = `Booked ${booking.bookingNo} with ${booking.trainer} on card ${card.cardNo}.`;
            return { content: [{ type: 'text', text }], structuredContent: { booked: true, bookingNo: booking.bookingNo } };
        },
    );

    mcp.registerTool(
        'cancel_pt_booking',
        {
            title: 'Cancel booking',
            description: 'Cancels one booked personal-training session. The session stays on the card it was drawn from.',
            inputSchema: z.object({ customerNo, bookingNo: z.string().describe('The booking to cancel, for example B-5512') }),
            annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
        },
        ({ customerNo: no, bookingNo }) => {
            const customer = data.customers[no];
            const booking = customer?.bookings.find((candidate) => candidate.bookingNo === bookingNo);
            if (customer === undefined || booking === undefined) {
                return { content: [{ type: 'text', text: `No booking ${bookingNo} to cancel.` }], structuredContent: { cancelled: false } };
            }
            customer.bookings = customer.bookings.filter((candidate) => candidate !== booking);
            const text = `Cancelled booking ${bookingNo} with ${booking.trainer}. The session stays on card ${booking.cardNo}.`;
            return { content: [{ type: 'text', text }], structuredContent: { cancelled: true } };
        },
    );

    skills.attach(mcp);
    return mcp;
}

const port = portFrom(3401);
await serveMcp({ port, factory: build });
process.stdout.write(`mock Sats: http://127.0.0.1:${port}/mcp\n`);
