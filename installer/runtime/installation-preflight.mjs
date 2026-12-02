import { assertInstalledTrust } from './installed-trust.mjs';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { statfs, readFile } from 'node:fs/promises';
import { ordinary, readRelease, compareVersions, hashFile, programParts } from './release.mjs';
import {
  installationRecord,
  installationPending,
  interruptedUpgradeBackup,
  samePath,
} from './installation-record.mjs';
import { readOrdinaryFile } from './safe-files.mjs';
import { preparationDirectory, validInstallationLayout } from './installation-layout.mjs';
import { missingInstallationRecord } from './installation-recovery.mjs';

export function existingAncestor(target) {
  while (!existsSync(target)) {
    const parent = path.dirname(target);
    if (parent === target) throw new Error('INSTALLATION_VOLUME_UNAVAILABLE');
    target = parent;
  }
  return target;
}

// Read-only checks; the coordinator repeats ownership checks under its operation lock.
export async function preflightInstallation({ app, data, source }) {
  if (![app, data, source].every(path.isAbsolute) || !validInstallationLayout(app, data, source))
    throw new Error('INSTALLATION_LAYOUT_INVALID');
  const release = await readRelease(source);
  if (existsSync(path.join(data, 'runtime/backup-workflow.json')))
    throw new Error('MAINTENANCE_REQUIRED');
  const recorded = existsSync(path.join(data, 'installation.json'));
  const record = recorded
    ? await installationRecord(data)
    : await missingInstallationRecord({ app, data });
  if (!record) {
    await preparationDirectory(app, release.buildId);
    if (!samePath(data, path.join(app, 'data')))
      throw new Error('INSTALLATION_DATA_DIRECTORY_REQUIRED');
    // Existing program files may be overwritten, but never follow junctions or hard links.
    for (const name of [...Object.keys(release.files), 'release.json']) {
      const target = path.join(app, name);
      if (existsSync(target)) await hashFile(target);
      await ordinary(existingAncestor(target));
    }
  } else {
    if (record.phase === 'uninstalled') throw new Error('INSTALLATION_OLD_DATA_PRESENT');
    if (!samePath(record.app, app)) throw new Error('UPGRADE_ORIGINAL_DIRECTORY_REQUIRED');
    assertInstalledTrust(app);
    if (
      record.phase === 'configuring' &&
      record.initialBuildId &&
      record.initialBuildId !== release.buildId
    )
      throw new Error('REPAIR_SAME_PACKAGE_REQUIRED');
    const pending = await installationPending(data);
    if (pending && (pending.buildId !== release.buildId || !samePath(pending.app, app)))
      throw new Error('REPAIR_SAME_PACKAGE_REQUIRED');
    const marker = path.join(data, 'runtime/maintenance.json');
    if (existsSync(marker)) {
      await ordinary(marker);
      const maintenance = JSON.parse(await readFile(marker, 'utf8'));
      const upgrading = record.phase === 'installed' && pending && pending.kind === undefined;
      const upgradeMarker =
        upgrading &&
        maintenance.format === 2 &&
        maintenance.kind === 'upgrade' &&
        maintenance.id === pending.id &&
        maintenance.buildId === pending.buildId;
      const interruptedBackup =
        upgrading &&
        pending.phase === 'backup' &&
        !pending.backup &&
        maintenance.kind === 'backup' &&
        interruptedUpgradeBackup(
          maintenance,
          JSON.parse(readOrdinaryFile(path.join(data, 'config.json'), 1024 * 1024).toString('utf8'))
            .database?.database,
        );
      if (!upgradeMarker && !interruptedBackup) throw new Error('MAINTENANCE_REQUIRED');
    }
    const old = await readRelease(app, false);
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
    const parent = existingAncestor(directory);
    await ordinary(parent);
    const space = await statfs(parent);
    if (space.bavail * space.bsize < 256 * 1024 * 1024) throw new Error('REPAIR_SPACE_REQUIRED');
  }
  return {
    app,
    data,
    buildId: release.buildId,
    mode: record ? 'apply' : 'new',
    recover: !!record && !recorded,
  };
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
