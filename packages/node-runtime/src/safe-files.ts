import {
  openSync,
  closeSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  readSync,
  writeFileSync,
  renameSync,
  unlinkSync,
  type Stats,
} from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';

export function ordinaryDirectory(directory: string): void {
  let current = path.resolve(directory);
  for (;;) {
    const info = lstatSync(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('UNSAFE_FILE_PATH');
    const parent = path.dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

function identity(a: Stats, b: Stats) {
  return a.dev === b.dev && a.ino === b.ino;
}

/** Validate the opened object before reading or writing. Never reopen by pathname. */
export function withOrdinaryFile<T>(
  file: string,
  flags: 'r' | 'r+' | 'wx',
  action: (fd: number, info: Stats) => T,
): T {
  ordinaryDirectory(path.dirname(file));
  const fd = openSync(file, flags, 0o600);
  try {
    const info = fstatSync(fd);
    const entry = lstatSync(file);
    ordinaryDirectory(path.dirname(file));
    if (!info.isFile() || info.nlink !== 1 || entry.isSymbolicLink() || !identity(info, entry))
      throw new Error('UNSAFE_FILE_PATH');
    return action(fd, info);
  } finally {
    closeSync(fd);
  }
}

export function readOrdinaryFile(file: string, maxBytes = 16 * 1024 * 1024): Buffer {
  return withOrdinaryFile(file, 'r', (fd, info) => {
    if (info.size > maxBytes) throw new Error('FILE_TOO_LARGE');
    const bytes = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (!count) break;
      length += count;
    }
    const after = fstatSync(fd);
    if (length !== info.size || after.size !== info.size || after.mtimeMs !== info.mtimeMs)
      throw new Error('FILE_CHANGED');
    return bytes.subarray(0, length);
  });
}

export function hashOrdinaryFile(file: string): string {
  return withOrdinaryFile(file, 'r', (fd, info) => {
    const hash = createHash('sha256');
    const buffer = Buffer.alloc(1024 * 1024);
    let total = 0;
    for (;;) {
      const count = readSync(fd, buffer, 0, buffer.length, null);
      if (!count) break;
      total += count;
      hash.update(buffer.subarray(0, count));
    }
    const after = fstatSync(fd);
    if (total !== info.size || after.size !== info.size || after.mtimeMs !== info.mtimeMs)
      throw new Error('FILE_CHANGED');
    return hash.digest('hex');
  });
}

export function createOrdinaryFile(file: string, bytes: string | Buffer): void {
  withOrdinaryFile(file, 'wx', (fd) => writeFileSync(fd, bytes));
}

export function replaceOrdinaryFile(
  file: string,
  bytes: string | Buffer,
  prepareReplacement?: (temporary: string) => void,
): void {
  // Reject an existing unsafe destination, but never truncate it through a pathname.
  try {
    withOrdinaryFile(file, 'r', () => {});
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const temp = path.join(path.dirname(file), '.' + randomUUID() + '.tmp');
  let owned = false;
  try {
    withOrdinaryFile(temp, 'wx', (fd) => {
      owned = true;
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    });
    prepareReplacement?.(temp);
    renameSync(temp, file);
    owned = false;
  } finally {
    if (owned) unlinkSync(temp);
  }
}

export function appendOrdinaryFile(file: string, text: string): void {
  try {
    withOrdinaryFile(file, 'r+', (fd, info) => {
      const bytes = Buffer.from(text);
      // Explicit position preserves the object checked on this handle.
      let offset = 0;
      while (offset < bytes.length) offset += writeSyncAt(fd, bytes, offset, info.size + offset);
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    createOrdinaryFile(file, text);
  }
}

import { writeSync } from 'node:fs';
function writeSyncAt(fd: number, bytes: Buffer, offset: number, position: number) {
  return writeSync(fd, bytes, offset, bytes.length - offset, position);
}
