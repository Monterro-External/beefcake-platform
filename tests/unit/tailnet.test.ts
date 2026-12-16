import { describe, expect, it } from 'vitest';
import { isCsrfOriginAllowed } from 'next/dist/server/app-render/csrf-protection.js';
// @ts-expect-error next.config.mjs is plain JavaScript, without a declaration file.
import config from '../../next.config.mjs';
import { hostFromStatus, portsFromServeStatus, tailnetUrl } from '../../scripts/tailnet.mjs';

const host = 'ai-server-01.tail9d099e.ts.net';

describe('tailnetUrl', () => {
  it('moves a published local URL to the tailnet name over HTTPS, keeping port, path and query', () => {
    expect(tailnetUrl('https://localhost:17200/login?t=abc', host, new Set([17200]))).toBe(
      `https://${host}:17200/login?t=abc`,
    );
  });

  it('puts the site on the default HTTPS port, since Next already holds 3000 on every address', () => {
    expect(tailnetUrl('http://localhost:3000/app', host, new Set([443]))).toBe(`https://${host}/app`);
  });

  it('gives nothing for a port that is not published, or without Tailscale', () => {
    expect(tailnetUrl('http://localhost:3300', host, new Set([443]))).toBeNull();
    expect(tailnetUrl('http://localhost:3000/app', null, new Set([443]))).toBeNull();
    expect(tailnetUrl('http://localhost:5432', host, new Set([443, 3300, 17200]))).toBeNull();
  });
});

describe('reading tailscale output', () => {
  it('takes the MagicDNS name without its final dot, and nothing while the machine is offline', () => {
    expect(hostFromStatus(JSON.stringify({ Self: { Online: true, DNSName: `${host}.` } }))).toBe(host);
    expect(hostFromStatus(JSON.stringify({ Self: { Online: false, DNSName: `${host}.` } }))).toBeNull();
    expect(hostFromStatus(JSON.stringify({}))).toBeNull();
  });

  it('lists the ports served over HTTPS, and none when serve prints nothing', () => {
    const status = { TCP: { '443': { HTTPS: true }, '3300': { HTTPS: true }, '8080': { HTTP: true } } };
    expect([...portsFromServeStatus(JSON.stringify(status))]).toEqual([443, 3300]);
    expect(portsFromServeStatus('\n').size).toBe(0);
  });
});

describe('the dev server origins', () => {
  it('accept a full MagicDNS name, by the same matching Next uses', () => {
    expect(isCsrfOriginAllowed(host, config.allowedDevOrigins)).toBe(true);
    expect(isCsrfOriginAllowed('127.0.0.1', config.allowedDevOrigins)).toBe(true);
    expect(isCsrfOriginAllowed('ts.net', config.allowedDevOrigins)).toBe(false);
  });
});
