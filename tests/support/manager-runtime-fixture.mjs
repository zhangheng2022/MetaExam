// Test-only ordinary-token host for the exact packaged app.asar. The distributed
// signed EXE remains unchanged and is separately checked for requireAdministrator.
import { cpSync, copyFileSync, mkdirSync, symlinkSync, readFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import { verifyManagerExecutionLevel } from '../../installer/packaging/manager-manifest.mjs';

export function managerRuntimeFixture(directory) {
  const payload = path.resolve('artifacts/payload');
  // The restricted Windows runner supplies an 8.3 TEMP path (RUNNER~1).
  // Launch using the native long path so Electron's module paths and file URL
  // use the same spelling; keep the production IPC origin check unchanged.
  const target = path.join(realpathSync.native(directory), 'ordinary-manager-host');
  const original = path.join(payload, 'manager/MetaExam.Manager.exe');
  verifyManagerExecutionLevel(original);
  const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
  const originalHash = hash(original);
  mkdirSync(target);
  cpSync(path.join(payload, 'manager'), path.join(target, 'manager'), {
    recursive: true,
    errorOnExist: true,
  });
  const exe = path.join(target, 'manager/MetaExam.Manager.exe');
  copyFileSync(path.resolve('apps/desktop/node_modules/electron/dist/electron.exe'), exe);
  verifyManagerExecutionLevel(exe, 'asInvoker');
  for (const name of ['runtime', 'server', 'maintenance'])
    symlinkSync(path.join(payload, name), path.join(target, name), 'junction');
  assert.equal(
    hash(path.join(target, 'manager/resources/app.asar')),
    hash(path.join(payload, 'manager/resources/app.asar')),
  );
  assert.equal(hash(original), originalHash);
  return exe;
}
