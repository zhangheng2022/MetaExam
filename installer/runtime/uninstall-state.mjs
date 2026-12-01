import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { ordinary } from './release.mjs';

// Uninstall retains data without creating a reuse/migration snapshot.
export async function prepareUninstall({ app, data }, platform) {
  await platform.authorize();
  for (const p of [app, data, path.join(data, 'installation.json')]) await ordinary(p);
  const record = JSON.parse(await readFile(path.join(data, 'installation.json'), 'utf8'));
  if (
    record.product !== 'MetaExam' ||
    record.app !== app ||
    record.data !== data ||
    !['installed', 'configuring', 'uninstalled'].includes(record.phase)
  )
    throw new Error('UNINSTALL_OWNERSHIP');
  if (
    existsSync(path.join(data, 'upgrade-pending.json')) ||
    existsSync(path.join(data, 'runtime/backup-workflow.json')) ||
    existsSync(path.join(data, 'runtime/maintenance.json'))
  )
    throw new Error('MAINTENANCE_REQUIRED');
  if (record.phase === 'uninstalled') return async () => {};
  return async () => {
    const temporary = path.join(data, 'installation.' + randomUUID() + '.tmp');
    await writeFile(temporary, JSON.stringify({ ...record, phase: 'uninstalled' }, null, 2), {
      flag: 'wx',
    });
    await rename(temporary, path.join(data, 'installation.json'));
  };
}
