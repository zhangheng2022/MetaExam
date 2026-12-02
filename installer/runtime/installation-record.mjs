import path from 'node:path';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { ordinary } from './release.mjs';

export const samePath = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

export function interruptedUpgradeBackup(marker, database) {
  if (
    marker?.format !== 1 ||
    marker.kind !== 'backup' ||
    typeof marker.id !== 'string' ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(marker.id) ||
    typeof database !== 'string' ||
    !database ||
    marker.database !== database ||
    !Number.isSafeInteger(marker.oldOid) ||
    marker.oldOid < 0 ||
    typeof marker.hadFiles !== 'boolean'
  )
    return false;
  const suffix = marker.id.replaceAll('-', '');
  return marker.old === 'metaexam_old_' + suffix && marker.fresh === 'metaexam_restore_' + suffix;
}

export async function installationRecord(data) {
  await ordinary(data);
  const file = path.join(data, 'installation.json');
  await ordinary(file);
  const record = JSON.parse(await readFile(file, 'utf8'));
  if (
    record.product !== 'MetaExam' ||
    !path.isAbsolute(record.app ?? '') ||
    !samePath(record.data, data) ||
    !['installed', 'configuring', 'uninstalled'].includes(record.phase)
  )
    throw new Error('INSTALLATION_RECORD_INVALID');
  return record;
}

export async function installationPending(data) {
  const file = path.join(data, 'upgrade-pending.json');
  if (!existsSync(file)) return undefined;
  await ordinary(file);
  const pending = JSON.parse(await readFile(file, 'utf8'));
  if (
    pending.format !== 1 ||
    !/^[a-f0-9-]{36}$/.test(pending.id) ||
    !path.isAbsolute(pending.app ?? '') ||
    !samePath(pending.data, data)
  )
    throw new Error('INSTALLATION_PENDING_INVALID');
  return pending;
}
