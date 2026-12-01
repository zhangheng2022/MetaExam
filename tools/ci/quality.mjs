import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { qualitySteps } from './results.mjs';

const commands = {
  ci: ['test', 'ci'],
  build: ['build'],
  types: ['typecheck'],
  lint: ['lint', '--max-warnings', '0'],
  format: ['format:check'],
  unit: ['test'],
};
const name = process.argv[2];
if (!qualitySteps.includes(name)) throw new Error('CI_QUALITY_TASK_INVALID');
const start = performance.now();
const child = spawn(
  process.execPath,
  [path.resolve('.tools/pnpm/node_modules/pnpm/bin/pnpm.cjs'), ...commands[name]],
  { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
);
let marker = !['ci', 'unit'].includes(name),
  tail = '';
child.stdout.on('data', (chunk) => {
  process.stdout.write(chunk);
  tail = (tail + chunk.toString()).slice(-4096);
  if (tail.includes('TEST_SUITE_COMPLETE: ' + name)) marker = true;
});
child.stderr.on('data', (chunk) => process.stderr.write(chunk));
const exitCode = await new Promise((resolve) => {
  child.once('error', () => resolve(1));
  child.once('close', (code) => resolve(code ?? 1));
});
const task = {
  name,
  exitCode,
  completed: marker,
  status: exitCode === 0 && marker ? 'success' : 'failure',
  seconds: Math.round((performance.now() - start) / 100) / 10,
};
mkdirSync('.local', { recursive: true });
writeFileSync(`.local/quality-${name}.json`, JSON.stringify(task));
process.exitCode = task.status === 'success' ? 0 : exitCode || 1;
