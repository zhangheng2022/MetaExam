import { test, expect, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { backupPlatform } from '../../apps/worker/src/backup-platform';
import { BackupWorkflow } from '../../apps/worker/src/backup-workflow';
import { secureDirectory } from '../../apps/worker/src/backup-maintenance';
import { runWindowsPowerShell } from '../../apps/worker/src/windows-powershell';
import { open, readFile, readdir } from 'node:fs/promises';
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
    await platform.preflight({ operation: 'create', directory: root });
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

test('Windows 备份 ACL 使用所选中文目录并限制为系统与管理员', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'MetaExam-acl-'));
  const folder = path.join(root, '考试备份');
  mkdirSync(folder);
  try {
    await secureDirectory(folder);
    const rules = await runWindowsPowerShell(
      "$a=[IO.Directory]::GetAccessControl([Console]::In.ReadToEnd()); [Console]::Write(($a.GetAccessRules($true,$false,[Security.Principal.SecurityIdentifier]) | ForEach-Object {$_.IdentityReference.Value}) -join ',')",
      10000,
      folder,
    );
    expect(rules.split(',').sort()).toEqual(['S-1-5-18', 'S-1-5-32-544']);
  } finally {
    // The fixture owner can restore inherited access before deleting the directory.
    await runWindowsPowerShell(
      '$p=[Console]::In.ReadToEnd(); $a=[IO.Directory]::GetAccessControl($p); $a.SetAccessRuleProtection($false,$true); [IO.Directory]::SetAccessControl($p,$a)',
      10000,
      folder,
    );
    rmSync(root, { recursive: true, force: true });
  }
});

test('工作流首次写盘失败及门禁被并发占用时不会停服或发布残缺记录', async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'MetaExam-workflow-write-'));
  const marker = path.join(home, 'backup-workflow.json');
  const request = { operation: 'create' as const, directory: home };
  const change = vi.fn();
  const platform = {
    home,
    inventory: async () => ({ api: true, worker: true }),
    preflight: async () => {},
    guard: async <T,>(action: () => Promise<T>) => action(),
    change,
    health: async () => {},
    recover: async () => ({ recovered: false }),
    progress: () => {},
  };
  const probe = await open(path.join(home, 'probe'), 'wx');
  const prototype = Object.getPrototypeOf(probe) as typeof probe;
  await probe.close();
  const action = vi.fn();
  try {
    const write = vi.spyOn(prototype, 'writeFile').mockImplementationOnce(async function (
      this: typeof probe,
    ) {
      await this.write('{"format":');
      throw new Error('DISK_FULL');
    });
    try {
      await expect(new BackupWorkflow(platform).run(request, action)).rejects.toThrow('DISK_FULL');
    } finally {
      write.mockRestore();
    }
    expect(await readdir(home)).toEqual(['probe']);
    platform.guard = async (run) => {
      writeFileSync(marker, 'prior-owner', { flag: 'wx' });
      return run();
    };
    await expect(new BackupWorkflow(platform).run(request, action)).rejects.toMatchObject({
      code: 'EEXIST',
    });
    expect(await readFile(marker, 'utf8')).toBe('prior-owner');
    expect(change).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
