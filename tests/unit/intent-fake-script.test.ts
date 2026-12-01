import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeScriptFrom } from '@/app/(tenant)/app/_intent/fake-script';

const SCRIPT = { unavailable: ['decide' as const] };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the cookie that scripts the fake intent engine', () => {
  it('is read as JSON, plain or URI-encoded, outside production', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(fakeScriptFrom(JSON.stringify(SCRIPT))).toEqual(SCRIPT);
    expect(fakeScriptFrom(encodeURIComponent(JSON.stringify(SCRIPT)))).toEqual(SCRIPT);
  });

  it('is never read in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(fakeScriptFrom(JSON.stringify(SCRIPT))).toBeUndefined();
  });

  it('is no script when it is missing or malformed', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(fakeScriptFrom(undefined)).toBeUndefined();
    expect(fakeScriptFrom('%E0%A4%A')).toBeUndefined();
    expect(fakeScriptFrom('{"slowMs":"soon"}')).toBeUndefined();
  });
});
