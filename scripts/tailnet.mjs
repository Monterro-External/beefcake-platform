#!/usr/bin/env node
// Reaches the local site from another machine in the same tailnet.
// `tailscale serve` publishes the site, Langfuse and the Aspire dashboard over
// HTTPS on this machine's MagicDNS name, proxying to the local ports, so the
// services that listen on localhost only are reachable too. Nothing restarts:
// the services still reach each other on localhost, and Langfuse redirects
// relative to the address the browser used, so it signs in on either.
//
//   npm run tailnet          publish the three ports and print the links
//   npm run tailnet -- off   stop publishing them
//   npm run tailnet -- status
//
// The serve config survives a restart of Tailscale and of the machine.
// It is visible to every device in the tailnet, never to the internet.
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/**
 * The tailnet port, the local port and where `tailscale serve` sends it.
 * The site goes on 443: Next listens on every address, the tailnet one too, so
 * serve cannot share its port. Langfuse and the dashboard listen on localhost
 * only and keep theirs. The dashboard has a self-signed certificate.
 */
export const SERVED = [
  { name: 'Site', port: 443, local: 3000, target: 'http://127.0.0.1:3000' },
  { name: 'Langfuse', port: 3300, local: 3300, target: 'http://127.0.0.1:3300' },
  { name: 'Aspire dashboard', port: 17200, local: 17200, target: 'https+insecure://localhost:17200' },
];

/** The tailnet address of a published port, without `:443`. */
const origin = (host, port) => (port === 443 ? `https://${host}` : `https://${host}:${port}`);

const tailscale = (args, timeout = 15_000) =>
  execFileSync('tailscale', args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] });

/** The MagicDNS name in `tailscale status --json`, or null while this machine is offline. */
export const hostFromStatus = (json) => {
  const self = JSON.parse(json).Self;
  return self?.Online && self.DNSName ? self.DNSName.replace(/\.$/, '') : null;
};

/** The ports published over HTTPS in `tailscale serve status --json`, which prints nothing when none are. */
export const portsFromServeStatus = (json) => {
  const tcp = JSON.parse(json.trim() || '{}').TCP ?? {};
  return new Set(Object.entries(tcp).filter(([, v]) => v.HTTPS).map(([port]) => Number(port)));
};

/** This machine's MagicDNS name, such as `ai-server-01.tail9d099e.ts.net`, or null without Tailscale. */
export const tailnetHost = () => {
  try {
    return hostFromStatus(tailscale(['status', '--json']));
  } catch {
    return null;
  }
};

/** The tailnet ports `tailscale serve` publishes over HTTPS. */
export const servedPorts = () => {
  try {
    return portsFromServeStatus(tailscale(['serve', 'status', '--json']));
  } catch {
    return new Set();
  }
};

/** The tailnet address of a local URL, or null when its port is not published. */
export const tailnetUrl = (localUrl, host = tailnetHost(), ports = servedPorts()) => {
  if (!host || !localUrl) return null;
  const url = new URL(localUrl);
  const served = SERVED.find((s) => s.local === Number(url.port));
  if (!served || !ports.has(served.port)) return null;
  return new URL(`${url.pathname}${url.search}${url.hash}`, origin(host, served.port)).toString();
};

/**
 * Runs `tailscale serve`, which waits forever while Serve is not enabled for
 * the tailnet. On macOS `tailscale` is a shell wrapper around the app, so the
 * timeout stops the whole process group, not just the wrapper.
 */
const serve = (args, timeout = 15_000) =>
  new Promise((done) => {
    const child = spawn('tailscale', ['serve', ...args], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (out += chunk));
    const timer = setTimeout(() => process.kill(-child.pid, 'SIGTERM'), timeout);
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ ok: code === 0, out });
    });
  });

const on = async (host) => {
  for (const { port, target } of SERVED) {
    const { ok, out } = await serve(['--bg', '--yes', `--https=${port}`, target]);
    if (!ok) {
      const link = out.match(/https:\/\/login\.tailscale\.com\/\S+/)?.[0];
      console.error(link ? `Serve is not enabled on this tailnet. Enable it once at\n  ${link}\nthen run this again.` : out);
      process.exit(1);
    }
  }
  status(host);
};

const off = async () => {
  const outs = [];
  for (const { port } of SERVED) outs.push((await serve([`--https=${port}`, 'off'])).out);
  // Stopping a port that is not published fails too, so the status decides.
  const left = SERVED.filter(({ port }) => servedPorts().has(port));
  if (left.length) {
    console.error(`Still published: ${left.map(({ name }) => name).join(', ')}.\n${outs.join('').trim()}`);
    process.exit(1);
  }
  console.log('Stopped publishing the site, Langfuse and the dashboard on the tailnet.');
};

const status = (host) => {
  const ports = servedPorts();
  for (const { name, port } of SERVED) {
    console.log(`  ${name.padEnd(17)} ${ports.has(port) ? origin(host, port) : 'not published'}`);
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const host = tailnetHost();
  if (!host) {
    console.error('Tailscale is not installed, not running or not signed in on this machine.');
    process.exit(1);
  }
  const command = process.argv[2] ?? 'on';
  if (command === 'on') await on(host);
  else if (command === 'off') await off();
  else if (command === 'status') status(host);
  else {
    console.error(`Unknown command ${command}: use on, off or status.`);
    process.exit(1);
  }
}
