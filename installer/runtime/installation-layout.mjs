import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { ordinary } from './release.mjs';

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
