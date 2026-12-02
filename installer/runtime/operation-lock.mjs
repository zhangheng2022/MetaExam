import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { readSync, writeFileSync, fsyncSync, renameSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { installationRecord } from './installation-record.mjs';
import { withOrdinaryFile } from './safe-files.mjs';
function withLock(file, action, allowIncomplete = false) {
  return withOrdinaryFile(file, 'r', (fd, info) => {
    if (info.size > 4096) throw new Error('REPAIR_LOCK_INVALID');
    const bytes = Buffer.alloc(4097);
    const length = readSync(fd, bytes, 0, bytes.length, 0);
    if (length !== info.size) throw new Error('REPAIR_LOCK_INVALID');
    const raw = bytes.subarray(0, length).toString('utf8');
    let record;
    try {
      record = JSON.parse(raw);
    } catch {
      // Older writers could die partway through their fixed {pid,token} record.
      if (!allowIncomplete) throw new Error('REPAIR_LOCK_INVALID');
      if ('{"pid":'.startsWith(raw)) return action({}, info);
      const match = /^\{"pid":([1-9]\d*)(.*)$/.exec(raw);
      if (!match) throw new Error('REPAIR_LOCK_INVALID');
      const tail = match[2];
      if (!',"token":"'.startsWith(tail) && !/^,"token":"[a-f0-9-]{0,36}"?$/.test(tail))
        throw new Error('REPAIR_LOCK_INVALID');
      return action({ pid: Number(match[1]) }, info);
    }
    if (!Number.isSafeInteger(record?.pid) || record.pid < 1)
      throw new Error('REPAIR_LOCK_INVALID');
    return action(record, info);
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
      const archive = (previous) => {
        if (previous?.pid === undefined) {
          renameSync(file, file + '.abandoned-' + randomUUID());
          return;
        }
        if (!Number.isSafeInteger(previous?.pid) || previous.pid < 1)
          throw new Error('REPAIR_LOCK_INVALID');
        let active = true;
        try {
          process.kill(previous.pid, 0);
        } catch (error) {
          if (error.code === 'ESRCH') active = false;
        }
        if (active) throw new Error('REPAIR_ALREADY_RUNNING');
        renameSync(file, file + '.abandoned-' + randomUUID());
      };
      try {
        withLock(file, archive);
      } catch (error) {
        if (error.message !== 'REPAIR_LOCK_INVALID') throw error;
        // Only an owned installation under its exclusive named mutex may quarantine
        // a truncated legacy record. Child lock inheritance never accepts it.
        await installationRecord(data).catch(() => {
          throw new Error('REPAIR_LOCK_INVALID');
        });
        withLock(file, (previous) => archive(previous), true);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const temporary = file + '.' + token + '.tmp';
    identity = withOrdinaryFile(temporary, 'wx', (fd, info) => {
      writeFileSync(fd, JSON.stringify({ pid: process.pid, token }));
      fsyncSync(fd);
      return { dev: info.dev, ino: info.ino };
    });
    // File.Move fails if the destination was created, including by a legacy
    // process. A successful move publishes exactly one name and one hard link.
    try {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "$ErrorActionPreference='Stop'; [Console]::InputEncoding=[Text.UTF8Encoding]::new($false); $p=[Console]::In.ReadToEnd() | ConvertFrom-Json; [IO.File]::Move($p.source,$p.target)",
        ],
        {
          input: JSON.stringify({ source: temporary, target: file }),
          stdio: ['pipe', 'ignore', 'pipe'],
          windowsHide: true,
          timeout: 10000,
        },
      );
    } catch (error) {
      // If the command timed out after the move, the opened identity and full
      // token still prove that this process owns the published record.
      let published = false;
      try {
        published = withLock(
          file,
          (record, info) =>
            record.pid === process.pid &&
            record.token === token &&
            info.dev === identity.dev &&
            info.ino === identity.ino,
        );
      } catch {
        /* still unclaimed */
      }
      if (!published) {
        unlinkSync(temporary);
        throw Object.assign(new Error('REPAIR_LOCK_PUBLISH_FAILED'), { status: error.status });
      }
    }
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
