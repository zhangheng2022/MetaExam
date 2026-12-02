import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import react from '@vitejs/plugin-react';

export default defineConfig({
  test: {
    globals: false,
    allowOnly: false,
    passWithNoTests: false,
    retry: 0,
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    hookTimeout: 60_000,
    teardownTimeout: 60_000,
    reporters: ['default', './tools/testing/strict-reporter.mjs'],
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          sequence: { groupOrder: 0 },
          server: { deps: { external: [/[/\\](apps|packages)[/\\][^/\\]+[/\\]dist[/\\]/] } },
          environment: 'node',
          include: ['tests/unit/**/*.test.{ts,mts,mjs}'],
          pool: 'forks',
          maxWorkers: 4,
          testTimeout: 30_000,
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          sequence: { groupOrder: 2 },
          server: { deps: { external: [/[/\\](apps|packages)[/\\][^/\\]+[/\\]dist[/\\]/] } },
          environment: 'node',
          include: ['tests/integration/**/*.test.mts'],
          pool: 'forks',
          maxWorkers: 2,
          fileParallelism: false,
          testTimeout: 180_000,
        },
      },
      {
        extends: true,
        plugins: [react()],
        test: {
          name: 'component',
          sequence: { groupOrder: 1 },
          include: ['tests/component/**/*.test.tsx'],
          testTimeout: 30_000,
          maxWorkers: 2,
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({ launchOptions: { channel: 'msedge' } }),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: [
        'packages/*/src/**/*.{ts,tsx}',
        'apps/*/src/**/*.{ts,tsx}',
        'apps/*/renderer/**/*.{ts,tsx}',
        'packages/*/dist/**/*.js',
        'apps/*/dist/**/*.js',
      ],
      exclude: ['**/*.d.ts', 'apps/web/dist/**'],
      reporter: ['text', 'json', 'json-summary', 'html'],
      reportsDirectory: 'artifacts/coverage',
    },
  },
});
