import path from 'node:path';
import { ordinary } from './release.mjs';

export async function closeInstalledManager(app, run) {
  await ordinary(app);
  await run(
    path.join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32/WindowsPowerShell/v1.0/powershell.exe',
    ),
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      path.join(import.meta.dirname, 'manager-shutdown.ps1'),
    ],
    { timeout: 90000 },
    app,
  );
}
