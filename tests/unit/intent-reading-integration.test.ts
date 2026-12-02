/**
 * The weekly reading's Langfuse client comes from `createIntegrations()`, as
 * the trace log does: Langfuse whenever its three settings are set, the
 * in-memory fake otherwise. `npm run intent:reading` takes it from there and
 * refuses to run against the fake.
 */

import { describe, expect, it } from 'vitest';
import { createIntegrations } from '@/integrations';
import { DEFAULT_DEPS } from '@/intent-reading/cli';

const LANGFUSE = {
  LANGFUSE_BASE_URL: 'https://langfuse.test/',
  LANGFUSE_PUBLIC_KEY: 'pk-test',
  LANGFUSE_SECRET_KEY: 'sk-test',
};

describe('which reading client runs', () => {
  it('is Langfuse when all three settings are set', () => {
    expect(createIntegrations({ env: LANGFUSE }).reading.name).toBe('langfuse');
  });

  it.each(['LANGFUSE_BASE_URL', 'LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY'])('is the fake when %s is missing', (name) => {
    expect(createIntegrations({ env: { ...LANGFUSE, [name]: '' } }).reading.name).toBe('fake-reading');
  });

  it('is the fake in a test run', () => {
    expect(createIntegrations().reading.name).toBe('fake-reading');
  });
});

describe('the reading CLI', () => {
  it('reads the Langfuse that createIntegrations() gives for the settings', () => {
    expect(DEFAULT_DEPS.langfuse(LANGFUSE)?.name).toBe('langfuse');
  });

  it('has no client without the settings, so it sends nothing to a fake', () => {
    expect(DEFAULT_DEPS.langfuse({})).toBeNull();
  });
});
