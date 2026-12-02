import { test, expect } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
test.each(['vitest', 'playwright'] as const)(
  '%s 超时仍清理资源，未处理异常与跳过不能通过',
  (runner) => {
    const root = process.cwd();
    const directory = mkdtempSync(path.join(root, '.local/timeout-probe-'));
    const cleanup = () => {
      if (path.dirname(directory) !== path.join(root, '.local'))
        throw new Error('UNSAFE_TEST_DIRECTORY');
      rmSync(directory, { recursive: true, force: true });
    };
    try {
      const config = path.join(root, 'tests/support/probes/config.mjs');
      const configData = path.join(directory, 'config.json');
      const file = path.join(root, 'tests/support/probes', runner + '.test.mts');
      const marker = path.join(directory, 'cleaned');
      const report = path.join(directory, 'result.json');
      const slash = (file: string) => file.replaceAll('\\', '/');
      const configValue =
        runner === 'vitest'
          ? {
              test: {
                include: [slash(file)],
                allowOnly: false,
                passWithNoTests: false,
                reporters: [slash(path.join(root, 'tools/testing/strict-reporter.mjs'))],
                maxWorkers: 1,
                testTimeout: 200,
                hookTimeout: 2000,
              },
            }
          : {
              testDir: slash(path.dirname(file)),
              testMatch: path.basename(file),
              forbidOnly: true,
              retries: 0,
              workers: 1,
              timeout: 200,
              outputDir: slash(path.join(directory, 'output')),
              reporter: [[slash(path.join(root, 'tools/testing/playwright-reporter.mjs'))]],
            };
      writeFileSync(configData, JSON.stringify(configValue));
      const cli =
        runner === 'vitest'
          ? path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs')
          : require.resolve('@playwright/test/cli');
      const cases = ['timeout', 'late', 'skip', 'only', 'unhandled', 'cleanup'];
      for (const [index, body] of cases.entries()) {
        rmSync(marker, { force: true });
        const result = spawnSync(
          process.execPath,
          [cli, runner === 'vitest' ? 'run' : 'test', '--config', config],
          {
            cwd: root,
            windowsHide: true,
            encoding: 'utf8',
            timeout: 10_000,
            env: {
              ...process.env,
              METAEXAM_TEST_RESULT: report,
              METAEXAM_PROBE_CASE: body,
              METAEXAM_PROBE_CONFIG: configData,
              METAEXAM_PROBE_MARKER: marker,
            },
          },
        );
        expect(result.error, result.stdout + result.stderr).toBeUndefined();
        expect(result.status, result.stdout + result.stderr).not.toBe(0);
        if (index < 2) expect(readFileSync(marker, 'utf8')).toBe('cleaned');
      }
    } finally {
      cleanup();
    }
  },
);
