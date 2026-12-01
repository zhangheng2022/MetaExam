import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '../..');
const require = createRequire(import.meta.url);
export const suites = JSON.parse(readFileSync(path.join(root, 'tests/suites.json'), 'utf8'));

export function testPlan(argv) {
  const args = argv[0] === '--' ? argv.slice(1) : [...argv];
  const name = !args.length || args[0].startsWith('-') ? 'unit' : args.shift();
  const steps = Object.values(suites).find((group) => Object.hasOwn(group, name))?.[name];
  if (!steps) throw new Error(`未知测试：${name}；使用 test --list 查看可用名称。`);
  // pnpm previously appended arguments to the last command in an && chain.
  return steps.map((step, index) => [...step, ...(index === steps.length - 1 ? args : [])]);
}

export function runSteps(steps, cwd = root) {
  for (const [runner, ...args] of steps) {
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
    });
    if (result.error) {
      console.error(`测试进程无法启动：${result.error.message}`);
      return 1;
    }
    if (result.status !== 0) return result.status ?? (result.signal === 'SIGINT' ? 130 : 1);
  }
  return 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2).filter((arg, index) => index !== 0 || arg !== '--');
  if (args.length === 1 && ['--list', '--help', '-h'].includes(args[0])) {
    console.log('用法：./tools/run.ps1 test [名称] [测试参数]；不指定名称时运行 unit。');
    for (const [group, tests] of Object.entries(suites))
      console.log(`\n${group}\n  ${Object.keys(tests).join('  ')}`);
    console.log('\n专项测试按原顺序串行执行，失败即停止；dev 须独占运行。');
  } else {
    try {
      process.exitCode = runSteps(testPlan(args));
      if (process.exitCode === 0) {
        const name = !args.length || args[0].startsWith('-') ? 'unit' : args[0];
        console.log('TEST_SUITE_COMPLETE: ' + name);
      }
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
