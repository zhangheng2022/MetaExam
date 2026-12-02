import path from 'node:path';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rename, rmdir } from 'node:fs/promises';
import { ordinary } from './release.mjs';
import { readOrdinaryFile, replaceOrdinaryFile } from './safe-files.mjs';

const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
export function separate(a, b) {
  const relative = path.relative(path.resolve(a), path.resolve(b));
  return relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative);
}
export function validInstallationLayout(app, data, source) {
  return (
    (same(data, path.join(app, 'data')) || (separate(app, data) && separate(data, app))) &&
    separate(app, source) &&
    separate(source, app) &&
    separate(data, source) &&
    separate(source, data)
  );
}

export async function preparationDirectory(app, buildId) {
  if (!/^[a-f0-9]{64}$/.test(buildId)) throw new Error('INSTALLATION_RELEASE_INVALID');
  const root = path.join(app, '.metaexam-install-preparing');
  if (existsSync(root)) {
    await ordinary(root);
    if ((await readdir(root)).some((name) => name !== buildId))
      throw new Error('REPAIR_SAME_PACKAGE_REQUIRED');
  }
  return root;
}

// Publish one protected, repairable data directory before registering any service.
export async function prepareFreshData({ app, data, buildId }, platform) {
  if (!same(data, path.join(app, 'data'))) throw new Error('INSTALLATION_LAYOUT_INVALID');
  const root = await preparationDirectory(app, buildId);
  const stage = path.join(root, buildId);
  for (const directory of [root, stage]) {
    if (existsSync(directory)) await ordinary(directory);
    await platform.secureDirectory(
      directory,
      existsSync(directory) && (await readdir(directory)).length > 0,
    );
  }
  // No service has been registered or database started in this private staging area.
  if (
    existsSync(path.join(stage, 'postgres')) &&
    (await readdir(path.join(stage, 'postgres'))).length
  )
    throw new Error('INSTALLATION_DATA_CHANGED');
  for (const sub of [
    'secrets',
    'runtime',
    'postgres',
    'logs/api',
    'logs/worker',
    'logs/postgres',
  ]) {
    await mkdir(path.join(stage, sub), { recursive: true });
    await ordinary(path.join(stage, sub));
  }
  for (const name of ['database.dpapi', 'owner.dpapi']) {
    const file = path.join(stage, 'secrets', name);
    if (existsSync(file)) {
      if (!readOrdinaryFile(file, 16384).length) throw new Error('INSTALLATION_CREDENTIAL_INVALID');
    } else replaceOrdinaryFile(file, await platform.protectPassword());
  }
  replaceOrdinaryFile(path.join(stage, 'config.json'), JSON.stringify(platform.config, null, 2));
  replaceOrdinaryFile(
    path.join(stage, 'public-config.json'),
    JSON.stringify({ api: { port: platform.config.api.port } }),
  );
  replaceOrdinaryFile(
    path.join(stage, 'installation.json'),
    JSON.stringify(
      { product: 'MetaExam', app, data, phase: 'configuring', initialBuildId: buildId },
      null,
      2,
    ),
  );
  if (existsSync(data)) {
    await ordinary(data);
    // rmdir only accepts an empty target, including in the presence of a concurrent writer.
    await rmdir(data);
  }
  await rename(stage, data);
  await rmdir(root);
}

// Keep atomic component renames on the program volume, including legacy D:/C:
// installations. The immutable candidate and database backup remain in data.
export async function programRecoveryDirectory(app, data, work, kind, id, secure) {
  if (path.parse(app).root.toLowerCase() === path.parse(data).root.toLowerCase()) return work;
  if (!['repair', 'upgrade'].includes(kind) || !/^[a-f0-9-]{36}$/.test(id))
    throw new Error('INSTALLATION_RECOVERY_PATH_INVALID');
  const directory = path.join(app, '.metaexam-' + kind + '-' + id);
  await mkdir(directory, { recursive: true });
  await ordinary(directory);
  await secure(directory);
  await mkdir(path.join(directory, 'previous'), { recursive: true });
  await ordinary(path.join(directory, 'previous'));
  return directory;
}
