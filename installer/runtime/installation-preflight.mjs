import path from 'node:path';
import { existsSync } from 'node:fs';
import { readdir, statfs, readFile } from 'node:fs/promises';
import { ordinary, readRelease, compareVersions, hashFile, programParts } from './release.mjs';
import {
  installationRecord,
  installationPending,
  samePath,
  validateRelocationTarget,
} from './installation-record.mjs';
import { readUninstallSnapshot } from './uninstall-state.mjs';
import { validInstallationLayout } from './installation-layout.mjs';

// Read-only checks; the coordinator repeats ownership checks under its operation lock.
export async function preflightInstallation({ app, data, source }) {
  if (![app, data, source].every(path.isAbsolute) || !validInstallationLayout(app, data, source))
    throw new Error('INSTALLATION_LAYOUT_INVALID');
  const release = await readRelease(source);
  if (!existsSync(path.join(data, 'installation.json'))) {
    for (const directory of [app, data]) {
      if (existsSync(directory) && (await readdir(directory)).length)
        throw new Error('INSTALLATION_TARGET_NOT_EMPTY');
    }
  } else {
    const record = await installationRecord(data);
    const pending = await installationPending(data);
    const marker = path.join(data, 'runtime/maintenance.json');
    if (existsSync(marker)) {
      await ordinary(marker);
      const maintenance = JSON.parse(await readFile(marker, 'utf8'));
      if (
        !pending ||
        pending.kind === 'install-repair' ||
        maintenance.kind !== 'upgrade' ||
        maintenance.id !== pending.id
      )
        throw new Error('MAINTENANCE_REQUIRED');
    }
    if (pending && (pending.buildId !== release.buildId || !samePath(pending.app, app)))
      throw new Error('REPAIR_SAME_PACKAGE_REQUIRED');
    if (!samePath(record.app, app)) {
      if (record.phase !== 'uninstalled') throw new Error('UPGRADE_ORIGINAL_DIRECTORY_REQUIRED');
      if (!pending) await validateRelocationTarget(app, record.app, data);
    }
    const old =
      record.phase === 'uninstalled'
        ? (await readUninstallSnapshot(data, record)).release
        : await readRelease(record.app, false);
    if (compareVersions(release.version, old.version) < 0)
      throw new Error('UPGRADE_DOWNGRADE_FORBIDDEN');
    if (record.phase !== 'installed') {
      if (JSON.stringify(release.migrations) !== JSON.stringify(old.migrations))
        throw new Error('REPAIR_SCHEMA_MISMATCH');
      for (const [file, hash] of Object.entries(release.files))
        if (/^(runtime|postgres|vendor)\//.test(file) && old.files[file] !== hash)
          throw new Error('REPAIR_RUNTIME_MISMATCH');
    }
  }
  for (const directory of [app, data]) {
    let parent = directory;
    while (!existsSync(parent)) parent = path.dirname(parent);
    await ordinary(parent);
    const space = await statfs(parent);
    if (space.bavail * space.bsize < 256 * 1024 * 1024) throw new Error('REPAIR_SPACE_REQUIRED');
  }
  return { app, data, buildId: release.buildId };
}

// Recover an interrupted installer handoff after the coordinator committed health.
export async function installationAlreadyCommitted({ app, data, source }) {
  const record = await installationRecord(data);
  const release = await readRelease(source, false);
  if (
    record.phase !== 'installed' ||
    record.buildId !== release.buildId ||
    !samePath(record.app, app) ||
    (await installationPending(data))
  )
    return false;
  if ((await readRelease(app, false)).buildId !== release.buildId)
    throw new Error('INSTALLATION_COMMIT_MISMATCH');
  for (const [name, hash] of Object.entries(release.files)) {
    if (
      ![...programParts, 'runtime', 'postgres', 'vendor'].some((part) =>
        name.startsWith(part + '/'),
      )
    )
      continue;
    await ordinary(path.join(app, name));
    if ((await hashFile(path.join(app, name))) !== hash)
      throw new Error('INSTALLATION_COMMIT_MISMATCH');
  }
  return true;
}
