import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { open, rm } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { ordinaryDirectory } from './safe-files';

// File.Move within the same Windows directory is atomic and refuses a pre-existing
// destination. Node's rename replaces it, and hard links briefly expose two names.
const moveScript = [
  'try { [IO.File]::Move($env:METAEXAM_MOVE_FROM, $env:METAEXAM_MOVE_TO); exit 0 }',
  'catch [IO.IOException] { if (($_.Exception.GetBaseException().HResult -band 65535) -in 80,183) { exit 17 }; exit 1 }',
].join('\n');
const run = promisify(execFile);

/** Publish complete bytes at a new name on a supported Windows installation. */
export async function publishNewFile(file: string, bytes: string | Buffer) {
  const target = path.resolve(file);
  const directory = path.dirname(target);
  ordinaryDirectory(directory);
  const temp = path.join(directory, '.' + randomUUID() + '.tmp');
  const handle = await open(temp, 'wx', 0o600);
  let published = false;
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const powershell = path.join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32/WindowsPowerShell/v1.0/powershell.exe',
    );
    try {
      await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', moveScript], {
        windowsHide: true,
        env: { ...process.env, METAEXAM_MOVE_FROM: temp, METAEXAM_MOVE_TO: target },
      });
      published = true;
    } catch (error) {
      if ((error as { code?: number }).code === 17)
        throw Object.assign(new Error('FILE_EXISTS'), { code: 'EEXIST' });
      throw error;
    }
  } finally {
    if (!published) await rm(temp, { force: true });
  }
}
