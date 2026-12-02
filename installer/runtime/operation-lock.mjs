import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { withOrdinaryFile } from './safe-files.mjs';
function withLock(file, action) {
  return withOrdinaryFile(file, 'r', (fd, info) => {
    if (info.size > 4096) throw new Error('REPAIR_LOCK_INVALID');
    const bytes = Buffer.alloc(4097);
    const length = readSync(fd, bytes, 0, bytes.length, 0);
    if (length !== info.size) throw new Error('REPAIR_LOCK_INVALID');
    return action(JSON.parse(bytes.subarray(0, length).toString('utf8')), info);
  });
}
async function mutex(data) {
  if (process.platform !== 'win32') throw new Error('INSTALLATION_PLATFORM_UNSUPPORTED');
  const identity = createHash('sha256').update(path.resolve(data).toLowerCase()).digest('hex');
  const child = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      path.join(import.meta.dirname, 'operation-mutex.ps1'),
      '-Identity',
      identity,
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  child.stdin.on('error', () => {});
  const exited = new Promise((resolve) => {
    child.once('error', () => resolve(-1));
    child.once('exit', (code) => resolve(code));
  });
  const release = async () => {
    child.stdin.end('\n');
    if ((await exited) !== 0) throw new Error('REPAIR_MUTEX_FAILED');
  };
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('REPAIR_MUTEX_TIMEOUT')), 10000);
      let output = '';
      child.stdout.on('data', (data) => {
        output += data.toString();
        if (output.includes('READY')) {
          clearTimeout(timer);
          resolve();
        } else if (output.includes('BUSY')) {
          clearTimeout(timer);
          reject(new Error('REPAIR_ALREADY_RUNNING'));
        }
      });
      void exited.then(() => {
        clearTimeout(timer);
        reject(new Error('REPAIR_MUTEX_FAILED'));
      });
    });
    return release;
  } catch (error) {
    await release().catch(() => {});
    throw error;
  }
}
export async function lockInstallation(data, parentToken) {
  const file = path.join(data, 'install-repair.lock');
  if (parentToken) {
    const parent = withLock(file, (record) => record);
    if (parent.pid !== process.ppid || parent.token !== parentToken)
      throw new Error('REPAIR_LOCK_INVALID');
    process.kill(parent.pid, 0);
    return async () => {};
  }
  const release = await mutex(data);
  const token = randomUUID();
  let identity;
  try {
    try {
      withLock(file, (previous) => {
        if (!Number.isSafeInteger(previous.pid) || previous.pid < 1)
          throw new Error('REPAIR_LOCK_INVALID');
        let active = true;
        try {
          process.kill(previous.pid, 0);
        } catch (error) {
          if (error.code === 'ESRCH') active = false;
        }
        if (active) throw new Error('REPAIR_ALREADY_RUNNING');
        renameSync(file, file + '.abandoned-' + randomUUID());
      });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    identity = withOrdinaryFile(file, 'wx', (fd, info) => {
      writeFileSync(fd, JSON.stringify({ pid: process.pid, token }));
      return { dev: info.dev, ino: info.ino };
    });
  } catch (error) {
    await release();
    throw error;
  }
  let closed = false;
  return async () => {
    if (closed) return;
    closed = true;
    try {
      withLock(file, (owner, info) => {
        if (
          owner.pid !== process.pid ||
          owner.token !== token ||
          info.dev !== identity.dev ||
          info.ino !== identity.ino
        )
          throw new Error('REPAIR_LOCK_CHANGED');
        unlinkSync(file);
      });
    } finally {
      await release();
    }
  };
}
