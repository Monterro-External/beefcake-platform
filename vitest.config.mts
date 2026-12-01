import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // tsconfig.json keeps `jsx: preserve` for Next; a unit test that renders a
  // component from src/components/ui needs the JSX compiled.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    // Whatever the shell has set, a test run never selects the live intent engine
    // and never logs to Langfuse (ADR-0010).
    env: { INTENT_ENGINE: 'fake', LANGFUSE_BASE_URL: '', LANGFUSE_PUBLIC_KEY: '', LANGFUSE_SECRET_KEY: '' },
    coverage: {
      provider: 'v8',
      include: ['src/domain/**', 'src/db/repositories/**', 'src/integrations/**'],
      reporter: ['text', 'json-summary'],
    },
  },
});
