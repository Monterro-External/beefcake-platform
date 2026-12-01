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
    coverage: {
      provider: 'v8',
      include: ['src/domain/**', 'src/db/repositories/**', 'src/integrations/**'],
      reporter: ['text', 'json-summary'],
    },
  },
});
