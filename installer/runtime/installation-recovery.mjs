import path from 'node:path';
import { existsSync } from 'node:fs';
import { readdir, writeFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { ordinary, hashFile, readRelease } from './release.mjs';
import { lockInstallation } from './operation-lock.mjs';

// Only inspect the selected installation. Never adopt another data location.
export async function missingInstallationRecord({ app, data }) {
  if (!existsSync(data)) return undefined;
  await ordinary(data);
  const entries = (await readdir(data)).filter((name) => name !== 'install-repair.lock');
  if (!entries.length) return undefined;
  if (
    existsSync(path.join(data, 'upgrade-pending.json')) ||
    existsSync(path.join(data, 'runtime/backup-workflow.json')) ||
    existsSync(path.join(data, 'runtime/maintenance.json'))
  )
    throw new Error('INSTALLATION_RECOVERY_MAINTENANCE_REQUIRED');
  const required = [
    ['config.json', 'INSTALLATION_RECOVERY_CONFIG_REQUIRED'],
    ['secrets/database.dpapi', 'INSTALLATION_RECOVERY_DATABASE_CREDENTIAL_REQUIRED'],
    ['secrets/owner.dpapi', 'INSTALLATION_RECOVERY_OWNER_CREDENTIAL_REQUIRED'],
  ];
  for (const [name, code] of required) {
    const file = path.join(data, name);
    if (!existsSync(file)) throw new Error(code);
    await ordinary(file);
    await hashFile(file);
  }
  if (!existsSync(path.join(app, 'release.json')))
    throw new Error('INSTALLATION_RECOVERY_RELEASE_REQUIRED');
  if (!existsSync(path.join(app, 'public-keys.json')))
    throw new Error('INSTALLATION_RECOVERY_TRUST_REQUIRED');
  await ordinary(path.join(app, 'public-keys.json'));
  await hashFile(path.join(app, 'public-keys.json'));
  const release = await readRelease(app, false);
  // Missing health evidence is never treated as a completed installation.
  return {
    product: 'MetaExam',
    app,
    data,
    phase: 'configuring',
    version: release.version,
    buildId: release.buildId,
  };
}

export async function recoverInstallationRecord(options, platform) {
  await platform.authorize();
  await ordinary(options.data);
  const unlock = await lockInstallation(options.data);
  try {
    const file = path.join(options.data, 'installation.json');
    if (existsSync(file)) return;
    const record = await missingInstallationRecord(options);
    if (!record) throw new Error('INSTALLATION_RECOVERY_CHANGED');
    // Validate protected configuration, service identities and runtime before writing.
    await platform.validate(record);
    const temporary = file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(
        temporary,
        JSON.stringify({ ...record, recoveredAt: new Date().toISOString() }, null, 2),
        { flag: 'wx' },
      );
      await platform.recordAccess(temporary);
      await rename(temporary, file);
    } finally {
      await unlink(temporary).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
  } finally {
    await unlock();
  }
}
