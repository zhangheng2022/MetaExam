import { test, expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { backupPlatform } from '../../apps/worker/src/backup-platform';
import type { BackupService, RuntimeConfig } from '../../packages/db/dist/index';

test('开发备份适配器不控制服务，维护标记和错误服务身份保持关闭', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'MetaExam-backup-platform-'));
  const home = path.join(root, 'runtime');
  mkdirSync(home);
  const calls: string[] = [];
  const service = {
    preflight: async () => {
      calls.push('preflight');
    },
    guardWorkflow: async () => {
      calls.push('guard');
    },
    recover: async () => {
      calls.push('recover');
    },
  } as unknown as BackupService;
  const runtime = { home } as RuntimeConfig;
  try {
    const platform = backupPlatform(runtime, service);
    expect(await platform.inventory()).toEqual({ api: false, worker: false });
    await platform.change('api', 'stop');
    await platform.preflight();
    await platform.guard(async () => {});
    await platform.recover();
    expect(calls).toEqual(['preflight', 'guard', 'recover']);
    writeFileSync(path.join(root, 'repair-pending.json'), '{}');
    await expect(platform.inventory()).rejects.toThrow('MAINTENANCE_REQUIRED');
    rmSync(path.join(root, 'repair-pending.json'));
    const unsafe = backupPlatform(
      { ...runtime, database: { user: 'unexpected' } } as RuntimeConfig,
      service,
      root,
    );
    await expect(unsafe.inventory()).rejects.toThrow('SERVICE_OWNERSHIP');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
