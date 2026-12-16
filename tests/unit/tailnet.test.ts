import { describe, expect, it } from 'vitest';
import { tailnetUrl } from '../../scripts/tailnet.mjs';

const host = 'ai-server-01.tail9d099e.ts.net';

describe('tailnetUrl', () => {
  it('moves a published local URL to the tailnet name over HTTPS, keeping port, path and query', () => {
    expect(tailnetUrl('https://localhost:17200/login?t=abc', host, new Set([17200]))).toBe(
      `https://${host}:17200/login?t=abc`,
    );
    expect(tailnetUrl('http://localhost:3000/app', host, new Set([3000]))).toBe(`https://${host}:3000/app`);
  });

  it('gives nothing for a port that is not published, or without Tailscale', () => {
    expect(tailnetUrl('http://localhost:3300', host, new Set([3000]))).toBeNull();
    expect(tailnetUrl('http://localhost:3000/app', null, new Set([3000]))).toBeNull();
  });
});
