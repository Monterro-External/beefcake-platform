import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';

import { hostHeaderValidation, originValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler, type McpServerFactory } from '@modelcontextprotocol/server';

/** A plain page next to the MCP endpoint. Returns whether it answered; otherwise the request gets a 404. */
export type PageHandler = (req: IncomingMessage, res: ServerResponse) => Promise<boolean> | boolean;

export interface ServeOptions {
    port: number;
    /** Builds one MCP server per request. */
    factory: McpServerFactory;
    /** Answers anything that is not `/mcp` or `/healthz`. */
    page?: PageHandler;
}

/**
 * Hostnames the endpoint answers to. Loopback by default; `MCP_ALLOWED_HOSTS`
 * (comma-separated) adds the public name when the endpoint is reached through
 * a tunnel, which is how a chat on the internet connects to a local server.
 */
function allowedHostnames(): string[] {
    const extra = (process.env.MCP_ALLOWED_HOSTS ?? '')
        .split(',')
        .map((host) => host.trim())
        .filter((host) => host !== '');
    return ['localhost', '127.0.0.1', '[::1]', ...extra];
}

/** Serves `factory` as MCP over Streamable HTTP at `/mcp`. Resolves once the port is bound. */
export function serveMcp({ port, factory, page }: ServeOptions): Promise<HttpServer> {
    const hostnames = allowedHostnames();
    const validHost = hostHeaderValidation(hostnames);
    const validOrigin = originValidation(hostnames);
    const mcp = toNodeHandler(createMcpHandler(factory));

    const server = createServer((req, res) => {
        void (async () => {
            // The guards answer 403 themselves and return false.
            if (!validHost(req, res) || !validOrigin(req, res)) return;
            const path = new URL(req.url ?? '/', 'http://localhost').pathname;
            if (path === '/healthz') {
                res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end('ok\n');
                return;
            }
            if (path === '/mcp') {
                await mcp(req, res);
                return;
            }
            if (page !== undefined && (await page(req, res))) return;
            res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found\n');
        })().catch((error: unknown) => {
            process.stderr.write(`request failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
            if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
            res.end('Internal error\n');
        });
    });

    // Inside a container the port is published, so it must listen on every interface there.
    const host = process.env.MCP_BIND ?? '127.0.0.1';
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve(server));
    });
}

/** The port from `PORT`, or the default. */
export function portFrom(fallback: number): number {
    const raw = process.env.PORT;
    if (raw === undefined || raw === '') return fallback;
    const port = Number(raw);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`PORT is not a port number: ${raw}`);
    return port;
}
