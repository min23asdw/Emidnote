import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/main.tsx', 'src/**/*.d.ts', 'src/workers/*.worker.ts'],
      reporter: ['text-summary', 'html'],
      // Spec §13 M4: the domain engine (lots, P&L, metrics) keeps ≥ 90% coverage.
      thresholds: { 'src/domain/**/*.ts': { statements: 90, branches: 90, functions: 90, lines: 90 } },
    },
  },
});
