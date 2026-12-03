import { test, expect, vi } from 'vitest';
import { open } from 'node:fs/promises';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { loadBackupKey } from '../../apps/worker/src/backup-maintenance';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readFileSync,
  writeFileSync,
  linkSync,
  unlinkSync,
  renameSync,
  symlinkSync,
  readSync,
  readdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import {
  readOrdinaryFile,
  publishNewFile,
  hashOrdinaryFile,
  createOrdinaryFile,
  replaceOrdinaryFile,
  appendOrdinaryFile,
  withOrdinaryFile,
  ordinaryDirectory,
  loopbackUrl,
  MaintenanceChallenges,
  maintenanceProof,
  stopLocalApi,
} from '../../packages/node-runtime/src/index';
import {
  storedFile,
  writeStoredFile,
  readStoredFile,
  removeStoredFile,
} from '../../packages/db/src/files';
import type { Database } from '../../packages/db/src/index';
import { lockInstallation } from '../../installer/runtime/operation-lock.mjs';

test('文件句柄、大小、硬链接、目录链接、排他创建与原子替换保护', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'MetaExam-safe-file-'));
  try {
    const file = path.join(root, 'a');
    createOrdinaryFile(file, 'original');
    expect(readOrdinaryFile(file).toString()).toBe('original');
    expect(hashOrdinaryFile(file)).toBe(createHash('sha256').update('original').digest('hex'));
    expect(() => readOrdinaryFile(file, 2)).toThrow('FILE_TOO_LARGE');
    expect(() => createOrdinaryFile(file, 'changed')).toThrow();
    expect(readFileSync(file, 'utf8')).toBe('original');
    expect(() => readOrdinaryFile(root)).toThrow('UNSAFE_FILE_PATH');
    expect(() => ordinaryDirectory(file)).toThrow('UNSAFE_FILE_PATH');
    const alias = path.join(root, 'alias');
    linkSync(file, alias);
    expect(() => readOrdinaryFile(file)).toThrow('UNSAFE_FILE_PATH');
    expect(() => replaceOrdinaryFile(alias, 'bad')).toThrow('UNSAFE_FILE_PATH');
    expect(() => appendOrdinaryFile(alias, 'bad')).toThrow('UNSAFE_FILE_PATH');
    unlinkSync(alias);
    expect(() =>
      replaceOrdinaryFile(file, 'new', (temporary) => {
        expect(readOrdinaryFile(temporary).toString()).toBe('new');
        expect(readOrdinaryFile(file).toString()).toBe('original');
        throw new Error('ACL_FAILED');
      }),
    ).toThrow('ACL_FAILED');
    expect(readOrdinaryFile(file).toString()).toBe('original');
    replaceOrdinaryFile(file, 'new');
    appendOrdinaryFile(file, '-appended');
    expect(readOrdinaryFile(file).toString()).toBe('new-appended');
    const fresh = path.join(root, 'fresh');
    appendOrdinaryFile(fresh, 'first');
    replaceOrdinaryFile(path.join(root, 'new'), 'created');
    expect(readOrdinaryFile(fresh).toString()).toBe('first');
    const directory = path.join(root, 'dir');
    mkdirSync(directory);
    symlinkSync(directory, path.join(root, 'junction'), 'junction');
    expect(() => createOrdinaryFile(path.join(root, 'junction', 'outside'), 'bad')).toThrow(
      'UNSAFE_FILE_PATH',
    );
    withOrdinaryFile(file, 'r', (fd) => {
      renameSync(file, path.join(root, 'previous'));
      writeFileSync(file, 'substitute');
      const buffer = Buffer.alloc(12);
      readSync(fd, buffer, 0, buffer.length, 0);
      expect(buffer.toString()).toBe('new-appended');
    });
    expect(readdirSync(root).filter((x) => x.endsWith('.tmp'))).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('附件拒绝越界及非法目录，重复写入不覆盖历史内容', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'MetaExam-file-id-'));
  const db = { config: { home: root } } as Database;
  const id = 'a'.repeat(36);
  try {
    for (const invalid of ['../outside', '/absolute', 'C:\\outside', 'a'.repeat(35), '\0'])
      expect(() => storedFile(db, 'images', invalid)).toThrow('INVALID_FILE_ID');
    expect(() => storedFile(db, 'other' as 'images', id)).toThrow('INVALID_FILE_KIND');
    await writeStoredFile(db, 'images', id, Buffer.from('history'));
    await expect(writeStoredFile(db, 'images', id, Buffer.from('replacement'))).rejects.toThrow();
    expect((await readStoredFile(db, 'images', id)).toString()).toBe('history');
    expect(readdirSync(path.join(root, 'files/images'))).toHaveLength(1);
    await expect(readStoredFile(db, 'imports', id)).rejects.toThrow();
    await writeStoredFile(db, 'imports', id, Buffer.from('import'));
    expect((await readStoredFile(db, 'imports', id)).toString()).toBe('import');
    await removeStoredFile(db, 'imports', id);
    await removeStoredFile(db, 'imports', id);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('维护标记更新刷盘失败时保留完整旧标记并清除本次临时文件', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'MetaExam-journal-'));
  const marker = path.join(root, 'maintenance.json');
  try {
    writeFileSync(marker, '{"oldOid":0}');
    vi.spyOn(fs, 'fsyncSync').mockImplementationOnce(() => {
      throw new Error('simulated flush failure');
    });
    syncBuiltinESMExports();
    expect(() => replaceOrdinaryFile(marker, '{"oldOid":42}')).toThrow('simulated flush failure');
    expect(readOrdinaryFile(marker).toString()).toBe('{"oldOid":0}');
    expect(readdirSync(root)).toEqual(['maintenance.json']);
  } finally {
    vi.restoreAllMocks();
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  }
});

test('读取或计算摘要时文件被截短会拒绝返回结果', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'MetaExam-truncated-'));
  const file = path.join(root, 'attachment');
  try {
    for (const inspect of [readOrdinaryFile, hashOrdinaryFile]) {
      writeFileSync(file, 'original bytes');
      vi.spyOn(fs, 'readSync').mockImplementationOnce(() => {
        fs.truncateSync(file, 0);
        return 0;
      });
      syncBuiltinESMExports();
      expect(() => inspect(file)).toThrow('FILE_CHANGED');
    }
  } finally {
    vi.restoreAllMocks();
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  }
});

test('首次发布遇到短写只清理自己创建的临时文件，竞争创建保留同一份密钥', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'MetaExam-发布-'));
  const other = path.join(root, '.other.tmp');
  const key = path.join(root, 'key');
  try {
    const sample = await open(other, 'wx');
    const prototype = Object.getPrototypeOf(sample);
    await sample.close();
    vi.spyOn(prototype, 'writeFile').mockImplementationOnce(async function (
      this: Awaited<ReturnType<typeof open>>,
    ) {
      await this.write(Buffer.from('half'));
      expect(readdirSync(root)).not.toContain('key');
      throw new Error('simulated short write');
    });
    await expect(publishNewFile(key, 'whole')).rejects.toThrow('simulated short write');
    expect(readdirSync(root)).toEqual(['.other.tmp']);
    const attachment = path.join(root, '不可替换.png');
    vi.stubEnv('SystemRoot', root);
    await expect(publishNewFile(attachment, 'interrupted')).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(readdirSync(root)).toEqual(['.other.tmp']);
    vi.unstubAllEnvs();
    await publishNewFile(attachment, Buffer.from('original'));
    expect(readOrdinaryFile(attachment).toString()).toBe('original');
    const occupied = path.join(root, 'directory');
    mkdirSync(occupied);
    await expect(publishNewFile(occupied, 'bad')).rejects.toThrow();
    const [first, second] = await Promise.all([loadBackupKey(root), loadBackupKey(root)]);
    expect(first.length).toBe(32);
    expect(second).toEqual(first);
    expect(await loadBackupKey(root)).toEqual(first);
    await expect(publishNewFile(key, 'other')).rejects.toMatchObject({ code: 'EEXIST' });
    expect(readOrdinaryFile(key)).toEqual(first);
    for (const damaged of [Buffer.alloc(3), Buffer.alloc(33)]) {
      writeFileSync(key, damaged);
      await expect(loadBackupKey(root)).rejects.toThrow('BACKUP_KEY_INVALID');
      expect(readFileSync(key)).toEqual(damaged);
    }
  } finally {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  }
});

test('回环地址拒绝字符串注入、越界端口及未知操作', () => {
  for (const port of [null, '3000', '3000@evil.invalid', 0, 65536, 1.5, NaN, Infinity])
    expect(() => loopbackUrl(port, 'live')).toThrow('INVALID_LOCAL_PORT');
  expect(loopbackUrl(3000, 'status')).toBe('http://127.0.0.1:3000/api/v1/system/status');
  expect(() => loopbackUrl(3000, 'evil' as 'live')).toThrow('INVALID_LOCAL_OPERATION');
});

test('维护证明一次性、过期、篡改、容量限制及重启失效', () => {
  let now = 0;
  const challenges = new MaintenanceChallenges(() => now);
  const token = randomBytes(32).toString('hex');
  const nonce = challenges.issue();
  const proof = 'MetaExam-HMAC ' + nonce + ':' + maintenanceProof(token, nonce);
  expect(challenges.verify(undefined, token)).toBe(false);
  expect(challenges.verify(proof, 'wrong')).toBe(false);
  expect(challenges.verify(proof, token)).toBe(true);
  expect(challenges.verify(proof, token)).toBe(false);
  const expired = challenges.issue();
  now = 30_000;
  expect(
    challenges.verify('MetaExam-HMAC ' + expired + ':' + maintenanceProof(token, expired), token),
  ).toBe(false);
  for (let i = 0; i < 64; i++) challenges.issue();
  expect(() => challenges.issue()).toThrow('MAINTENANCE_CHALLENGE_LIMIT');
  now += 30_000;
  const next = challenges.issue();
  expect(
    new MaintenanceChallenges().verify(
      'MetaExam-HMAC ' + next + ':' + maintenanceProof(token, next),
      token,
    ),
  ).toBe(false);
  expect(() => maintenanceProof(token, 'bad')).toThrow('INVALID_MAINTENANCE_CHALLENGE');
});

test('真实 HTTP 维护客户端不跟随重定向、不发送原令牌', async () => {
  const token = randomBytes(32).toString('hex');
  const challenges = new MaintenanceChallenges();
  let mode = 'ok';
  let phase = 'challenge';
  let calls = 0;
  const server = createServer((req, res) => {
    calls++;
    expect(req.headers.authorization ?? '').not.toContain(token);
    if (mode === 'redirect') {
      res.writeHead(302, { location: '/redirected' });
      res.end();
      return;
    }
    if (mode === 'failed') {
      res.writeHead(403);
      res.end();
      return;
    }
    if (phase === 'challenge') {
      expect(req.url).toBe('/api/v1/maintenance/challenge');
      phase = 'stop';
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(mode === 'invalid' ? {} : { nonce: challenges.issue() }));
    } else {
      res.writeHead(
        mode === 'stop-failed' || !challenges.verify(req.headers.authorization, token) ? 403 : 200,
      );
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('TEST_PORT');
  try {
    await stopLocalApi(address.port, token);
    mode = 'redirect';
    const before = calls;
    await expect(stopLocalApi(address.port, token)).rejects.toThrow();
    expect(calls - before).toBe(1);
    mode = 'failed';
    await expect(stopLocalApi(address.port, token)).rejects.toThrow('STOP_CHALLENGE_FAILED');
    mode = 'invalid';
    phase = 'challenge';
    await expect(stopLocalApi(address.port, token)).rejects.toThrow(
      'INVALID_MAINTENANCE_CHALLENGE',
    );
    mode = 'stop-failed';
    phase = 'challenge';
    await expect(stopLocalApi(address.port, token)).rejects.toThrow('STOP_FAILED');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('安装锁竞争、崩溃旧锁恢复与外来锁保护', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'MetaExam-install-lock-'));
  const file = path.join(root, 'install-repair.lock');
  try {
    const release = await lockInstallation(root);
    await expect(lockInstallation(root)).rejects.toThrow('REPAIR_ALREADY_RUNNING');
    await release();
    await release();
    const replaced = await lockInstallation(root);
    const contents = readFileSync(file);
    renameSync(file, file + '.original');
    writeFileSync(file, contents);
    await expect(replaced()).rejects.toThrow('REPAIR_LOCK_CHANGED');
    expect(readFileSync(file)).toEqual(contents);
    unlinkSync(file);
    createOrdinaryFile(file, JSON.stringify({ pid: 2147483647, token: 'old' }));
    const next = await lockInstallation(root);
    expect(readdirSync(root).some((x) => x.includes('.abandoned-'))).toBe(true);
    writeFileSync(file, JSON.stringify({ pid: process.pid, token: 'foreign' }));
    await expect(next()).rejects.toThrow('REPAIR_LOCK_CHANGED');
    expect(readFileSync(file, 'utf8')).toContain('foreign');
    await expect(lockInstallation(root, 'bad')).rejects.toThrow('REPAIR_LOCK_INVALID');
    writeFileSync(file, JSON.stringify({ pid: -1 }));
    await expect(lockInstallation(root)).rejects.toThrow('REPAIR_LOCK_INVALID');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
