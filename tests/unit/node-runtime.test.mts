import { test, expect } from 'vitest';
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
