import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const run = promisify(execFile);
const powershell = path.join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32/WindowsPowerShell/v1.0/powershell.exe',
);

export async function runWindowsPowerShell(script: string, timeout = 10000, input?: string) {
  const result = run(
    powershell,
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '[Console]::InputEncoding=[Text.UTF8Encoding]::new($false); ' +
        '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); ' +
        "$ErrorActionPreference='Stop'; " +
        script,
    ],
    { windowsHide: true, timeout, maxBuffer: 32768, encoding: 'utf8' },
  );
  if (input !== undefined) {
    result.child.stdin?.on('error', () => {});
    result.child.stdin?.end(input, 'utf8');
  }
  return (await result).stdout;
}
