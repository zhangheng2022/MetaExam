// @ts-check
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '../..');
const require = createRequire(import.meta.url);
/** @type {Record<string, Record<string, string[][]>>} */
export const suites = JSON.parse(readFileSync(path.join(root, 'tests/suites.json'), 'utf8'));

/** @param {string[]} argv */
export function testPlan(argv) {
  const args = argv[0] === '--' ? argv.slice(1) : [...argv];
  const name = !args.length || args[0]?.startsWith('-') ? 'unit' : (args.shift() ?? 'unit');
  const steps = Object.values(suites).find((group) => Object.hasOwn(group, name))?.[name];
  if (!steps) throw new Error(`未知测试：${name}；使用 test --list 查看可用名称。`);
  // pnpm previously appended arguments to the last command in an && chain.
  return steps.map((step, index) => [...step, ...(index === steps.length - 1 ? args : [])]);
}

/** @param {string[][]} steps @param {string} cwd */
export function runSteps(steps, cwd = root) {
  if (!steps.length) throw new Error('TEST_PLAN_EMPTY');
  for (const [runner, ...args] of steps) {
    if (!runner) throw new Error('TEST_STEP_EMPTY');
    const framework = ['vitest', 'playwright'].includes(runner);
    const evidence = path.join(root, 'artifacts/test-results', randomUUID(), 'result.json');
    if (framework) mkdirSync(path.dirname(evidence), { recursive: true });
    let executable;
    let parameters = args;
    switch (runner) {
      case 'node':
        executable = process.execPath;
        break;
      case 'tsx':
        executable = process.execPath;
        parameters = [require.resolve('tsx/cli'), ...args];
        break;
      case 'vitest':
        executable = process.execPath;
        parameters = [
          path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs'),
          ...args,
        ];
        break;
      case 'playwright':
        executable = process.execPath;
        parameters = [
          require.resolve('@playwright/test/cli'),
          ...args.filter((arg) => arg !== '--packaged'),
        ];
        break;
      case 'powershell.exe':
        executable = 'powershell.exe';
        break;
      default:
        throw new Error(`不支持的测试运行器：${runner}`);
    }
    console.log(`\n[test] ${runner} ${args.join(' ')}`);
    const result = spawnSync(executable, parameters, {
      cwd,
      stdio: 'inherit',
      windowsHide: true,
      shell: false,
      env: {
        ...process.env,
        ...(framework
          ? {
              METAEXAM_TEST_RESULT: evidence,
              METAEXAM_TEST_PACKAGED: args.includes('--packaged') ? '1' : '0',
            }
          : {}),
      },
    });
    if (result.error) {
      console.error(`测试进程无法启动：${result.error.message}`);
      return 1;
    }
    if (result.status !== 0) return result.status ?? (result.signal === 'SIGINT' ? 130 : 1);
    if (framework) {
      const report = JSON.parse(readFileSync(evidence, 'utf8'));
      if (
        report.format !== 1 ||
        report.runner !== runner ||
        !Number.isInteger(report.total) ||
        report.total < 1 ||
        report.passed !== report.total ||
        report.failed !== 0 ||
        report.skipped !== 0 ||
        report.errors !== 0
      )
        throw new Error('TEST_RESULT_INCOMPLETE');
    }
  }
  return 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2).filter((arg, index) => index !== 0 || arg !== '--');
  if (args.length === 1 && ['--list', '--help', '-h'].includes(args[0] ?? '')) {
    console.log('用法：./tools/run.ps1 test [名称] [测试参数]；不指定名称时运行 unit。');
    for (const [group, tests] of Object.entries(suites))
      console.log(`\n${group}\n  ${Object.keys(tests).join('  ')}`);
    console.log('\n专项测试按原顺序串行执行，失败即停止；dev 须独占运行。');
  } else {
    try {
      process.exitCode = runSteps(testPlan(args));
      if (process.exitCode === 0) {
        const name = !args.length || args[0]?.startsWith('-') ? 'unit' : args[0];
        console.log('TEST_SUITE_COMPLETE: ' + name);
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  }
}
