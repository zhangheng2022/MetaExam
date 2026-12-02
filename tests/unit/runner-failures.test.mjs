import { test, expect } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
test('真实 runner 拒绝空跑、跳过、only、断言和清理失败，成功输出可验证证据', () => {
  const root = process.cwd();
  const directory = mkdtempSync(path.join(root, '.local/runner-probe-'));
  const cleanup = () => {
    if (path.dirname(directory) !== path.join(root, '.local'))
      throw new Error('UNSAFE_TEST_DIRECTORY');
    rmSync(directory, { recursive: true, force: true });
  };
  try {
    const config = path.join(directory, 'vitest.config.mjs');
    const report = path.join(directory, 'result.json');
    const file = path.join(directory, 'probe.test.mjs');
    const reporter = path.join(root, 'tools/testing/strict-reporter.mjs');
    writeFileSync(
      config,
      `export default ${JSON.stringify({ test: { include: [file.replaceAll('\\', '/')], allowOnly: false, passWithNoTests: false, reporters: [reporter], maxWorkers: 1 } })};`,
    );
    const cli = path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs');
    for (const [body, success] of [
      ['', false],
      ["test.skip('skipped',()=>{});", false],
      ["test.only('only',()=>{});", false],
      ["test('assertion',()=>{expect(1).toBe(2)});", false],
      ["afterEach(()=>{throw new Error('cleanup')});test('cleanup',()=>{});", false],
      ["test('success',()=>{expect(1).toBe(1)});", true],
    ]) {
      if (existsSync(report)) rmSync(report);
      writeFileSync(file, "import {test,expect,afterEach} from 'vitest';\n" + body);
      const child = spawnSync(process.execPath, [cli, 'run', '--config', config], {
        cwd: root,
        windowsHide: true,
        encoding: 'utf8',
        timeout: 20_000,
        env: { ...process.env, METAEXAM_TEST_RESULT: report },
      });
      expect(child.error).toBeUndefined();
      expect(child.status === 0, child.stdout + child.stderr).toBe(success);
      if (success)
        expect(JSON.parse(readFileSync(report, 'utf8'))).toMatchObject({
          total: 1,
          passed: 1,
          failed: 0,
          skipped: 0,
          errors: 0,
        });
    }
  } finally {
    cleanup();
  }
});
