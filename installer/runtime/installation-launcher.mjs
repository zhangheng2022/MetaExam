import path from 'node:path';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';

// This dependency-free entry also reports import/startup failures before upgrade.log exists.
const [action, app, data, resultFile, ...settings] = process.argv.slice(2);
let code, failure, progress, mode;
try {
  if (!['preflight', 'apply', 'install'].includes(action) || !app || !data || !resultFile)
    throw new Error('INSTALLATION_ARGUMENTS');
  const { preflightInstallation, installationAlreadyCommitted } = await import(
    './installation-preflight.mjs'
  );
  const options = { app, data, source: path.resolve(import.meta.dirname, '..') };
  const { createRequire } = await import('node:module');
  createRequire(path.join(options.source, 'server/db.cjs'))('./db.cjs').requireAdministrator();
  const { assertDatabasePathEncoding } = await import('./windows-paths.mjs');
  assertDatabasePathEncoding([app, data]);
  progress = await import('./setup-progress.mjs');
  progress.setupStep('VALIDATE');
  if (action === 'install') {
    progress = await import('./setup-progress.mjs');
    if (path.resolve(data).toLowerCase() !== path.resolve(app, 'data').toLowerCase())
      throw new Error('INSTALLATION_DATA_DIRECTORY_REQUIRED');
    process.argv = [process.execPath, process.argv[1], 'install', app, data, ...settings];
    await import('./setup.mjs');
  } else {
    const plan = await preflightInstallation(options);
    mode = plan.mode;
    if (plan.recover) {
      progress.setupStep('RECOVER_RECORD');
      const { recoverInstallationRecord } = await import('./installation-recovery.mjs');
      const { repairWindows } = await import('./repair-windows.mjs');
      await recoverInstallationRecord(options, repairWindows(options));
    }
    if (mode === 'apply') {
      if (await installationAlreadyCommitted(options)) {
        const { lockInstallation } = await import('./operation-lock.mjs');
        const unlock = await lockInstallation(data);
        try {
          if (!(await installationAlreadyCommitted(options)))
            throw new Error('INSTALLATION_COMMIT_MISMATCH');
          const { repairWindows } = await import('./repair-windows.mjs');
          const { readRelease } = await import('./release.mjs');
          const platform = repairWindows(options);
          await platform.authorize();
          await platform.validate();
          await platform.bindLocation();
          await platform.healthy(
            await readRelease(options.source, false),
            new Date().toISOString(),
          );
        } finally {
          await unlock();
        }
      } else {
        process.argv = [process.execPath, process.argv[1], 'apply', app, data];
        const result = await import('./upgrade.mjs');
        if (process.exitCode)
          throw Object.assign(
            new Error(result.upgradeFailureCode ?? 'INSTALLATION_MAINTENANCE_FAILED'),
            { status: process.exitCode },
          );
      }
    } else {
      const { run } = await import('./upgrade-windows.mjs');
      const found = await run(
        path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "$ErrorActionPreference='Stop'; [Console]::Write(@(Get-CimInstance Win32_Service | Where-Object { $_.Name -in @('MetaExam.Api','MetaExam.Worker','MetaExam.Postgres') }).Count)",
        ],
      );
      if (found.trim() !== '0') throw new Error('INSTALLATION_SERVICES_ALREADY_EXIST');
      const { closeInstalledManager } = await import('./manager-shutdown.mjs');
      if (existsSync(app)) await closeInstalledManager(app, run);
    }
  }
  code = 'OK';
  if (action === 'install') {
    const { bindInstallationLocation } = await import('./installation-location.mjs');
    await bindInstallationLocation(app, data);
  }
  progress.setupStep('COMPLETE');
} catch (error) {
  failure = progress?.setupFailure(error);
  code =
    failure?.code ??
    (error instanceof Error && /^[A-Z_]+$/.test(error.message)
      ? error.message
      : 'INSTALLATION_START_FAILED');
  process.exitCode = failure?.exit ?? 1;
}
// Only an enum is returned, never child stderr, configuration or credentials.
await writeFile(
  resultFile,
  '\uFEFF[result]\r\ncode=' +
    code +
    '\r\nmode=' +
    (mode ?? 'new') +
    '\r\nstep=' +
    (failure?.step ?? (code === 'OK' ? 'COMPLETE' : 'START')) +
    '\r\nexit=' +
    (failure?.exit ?? process.exitCode ?? 0) +
    '\r\n',
  'utf16le',
);
