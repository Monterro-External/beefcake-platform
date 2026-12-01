import { describe, expect, it } from 'vitest';
import { isCrossSite } from '@/lib/same-origin';

const headers = (init: Record<string, string>) => new Headers(init);

describe('a request to a route handler that writes', () => {
  it('is same-site when its Origin is the host it was sent to', () => {
    expect(isCrossSite(headers({ host: 'localhost:3000', origin: 'http://localhost:3000' }))).toBe(false);
  });

  it('is cross-site when its Origin is another site, as a forged form post from one is', () => {
    expect(isCrossSite(headers({ host: 'localhost:3000', origin: 'https://evil.example' }))).toBe(true);
  });

  it('is cross-site when only the port differs', () => {
    expect(isCrossSite(headers({ host: 'localhost:3000', origin: 'http://localhost:4000' }))).toBe(true);
  });

  it('compares against the forwarded host behind a proxy', () => {
    expect(
      isCrossSite(headers({ host: 'web:3000', 'x-forwarded-host': 'app.beefcake.se', origin: 'https://app.beefcake.se' })),
    ).toBe(false);
  });

  it('is cross-site when the browser says so, whatever the Origin', () => {
    expect(isCrossSite(headers({ host: 'localhost:3000', 'sec-fetch-site': 'cross-site' }))).toBe(true);
  });

  it('is cross-site when the Origin is the opaque "null" a sandboxed page sends', () => {
    expect(isCrossSite(headers({ host: 'localhost:3000', origin: 'null' }))).toBe(true);
  });

  it('is let through with no Origin at all, as Next does for server actions: no browser posts cross-site without one', () => {
    expect(isCrossSite(headers({ host: 'localhost:3000' }))).toBe(false);
  });
});
