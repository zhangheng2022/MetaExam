import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { installedDataDirectory, installedConfigPath } = createRequire(import.meta.url)(
  '../apps/desktop/dist/installation-paths.js',
);

const root = mkdtempSync(path.join(tmpdir(), 'MetaExam-data-location-'));
const oldConfig = process.env.METAEXAM_CONFIG;
try {
  delete process.env.METAEXAM_CONFIG;
  assert.equal(
    installedDataDirectory(root),
    path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'MetaExam'),
  );
  const data = path.join(root, 'data');
  mkdirSync(data);
  writeFileSync(path.join(data, 'installation.json'), JSON.stringify({ phase: 'uninstalled' }));
  assert.equal(installedDataDirectory(root), data);
  assert.equal(installedConfigPath(root), path.join(data, 'config.json'));
  assert.equal(installedConfigPath(root, true), path.join(data, 'public-config.json'));
  const retained = path.join(root, '保留数据');
  mkdirSync(retained);
  const locator = path.join(root, 'installation-location.json');
  writeFileSync(locator, JSON.stringify({ format: 1, app: root, data: retained }));
  assert.equal(installedDataDirectory(root), retained);
  assert.equal(installedConfigPath(root, true), path.join(retained, 'public-config.json'));
  writeFileSync(locator, JSON.stringify({ format: 1, app: 'D:\\foreign', data: retained }));
  assert.throws(() => installedDataDirectory(root), /INSTALLATION_LOCATION_INVALID/);
  rmSync(locator);
  process.env.METAEXAM_CONFIG = path.join(root, 'development-config.json');
  assert.equal(installedConfigPath(root), process.env.METAEXAM_CONFIG);
  assert.equal(installedConfigPath(root, true), process.env.METAEXAM_CONFIG);
} finally {
  if (oldConfig === undefined) delete process.env.METAEXAM_CONFIG;
  else process.env.METAEXAM_CONFIG = oldConfig;
  assert.equal(path.dirname(root), path.resolve(tmpdir()));
  assert.ok(path.basename(root).startsWith('MetaExam-data-location-'));
  rmSync(root, { recursive: true, force: true });
}
console.log(
  'PASS manager discovers installation data, retained uninstall data, legacy data and development overrides',
);
