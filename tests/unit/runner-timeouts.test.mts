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
      const config = path.join(directory, 'config.mjs');
      const file = path.join(directory, 'probe.test.mts');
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
              testDir: slash(directory),
              testMatch: '**/*.test.mts',
              forbidOnly: true,
              retries: 0,
              workers: 1,
              timeout: 200,
              outputDir: slash(path.join(directory, 'output')),
              reporter: [[slash(path.join(root, 'tools/testing/playwright-reporter.mjs'))]],
            };
      writeFileSync(config, 'export default ' + JSON.stringify(configValue));
      const cli =
        runner === 'vitest'
          ? path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs')
          : require.resolve('@playwright/test/cli');
      const imports =
        runner === 'vitest'
          ? `import {test} from 'vitest';import {withResources} from ${JSON.stringify(slash(path.join(root, 'tests/support/vitest.mts')))};`
          : `import {test,withResources} from ${JSON.stringify(slash(path.join(root, 'tests/support/playwright.mts')))};`;
      const prefix =
        imports +
        `import{registerCleanup,acquireResource}from ${JSON.stringify(slash(path.join(root, 'tests/support/resources.mts')))};import{writeFileSync}from 'node:fs';`;
      const cases = [
        `test('timeout',()=>withResources(async()=>{registerCleanup(()=>writeFileSync(${JSON.stringify(marker)},'cleaned'));await new Promise(()=>{});}));`,
        `test('late acquisition',()=>withResources(async()=>{await acquireResource(()=>new Promise(resolve=>setTimeout(()=>resolve('ready'),400)),async()=>{writeFileSync(${JSON.stringify(marker)},'cleaned');});}));`,
        `test.skip('skip',()=>{});`,
        `test.only('only',()=>{});`,
        `test('unhandled',async()=>{queueMicrotask(()=>{throw new Error('synthetic unhandled')});await new Promise(resolve=>setTimeout(resolve,50));});`,
        `test('cleanup',()=>withResources(async()=>{registerCleanup(()=>{throw new Error('synthetic cleanup')});}));`,
      ];
      for (const [index, body] of cases.entries()) {
        rmSync(marker, { force: true });
        writeFileSync(file, prefix + body);
        const result = spawnSync(
          process.execPath,
          [cli, runner === 'vitest' ? 'run' : 'test', '--config', config],
          {
            cwd: root,
            windowsHide: true,
            encoding: 'utf8',
            timeout: 10_000,
            env: { ...process.env, METAEXAM_TEST_RESULT: report },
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
