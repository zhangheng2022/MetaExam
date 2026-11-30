import path from 'node:path';
import { writeFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { ordinary } from './release.mjs';

// Written only after ownership validation under the maintenance lock, or healthy setup.
export async function bindInstallationLocation(app, data) {
  await ordinary(app);
  await ordinary(data);
  const temporary = path.join(app, '.installation-location-' + randomUUID() + '.tmp');
  try {
    await writeFile(temporary, JSON.stringify({ format: 2, product: 'MetaExam', app, data }), {
      flag: 'wx',
    });
    await rename(temporary, path.join(app, 'installation-location.json'));
  } finally {
    await unlink(temporary).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}
