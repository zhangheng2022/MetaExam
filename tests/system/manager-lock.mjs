import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lockInstallation } from '../../installer/runtime/operation-lock.mjs';

test('exclusive maintenance archives truncated legacy records only for an owned installation', async (t) => {
  const data = await mkdtemp(path.join(tmpdir(), 'MetaExam-manager-lock-'));
  t.after(() => rm(data, { recursive: true, force: true }));
  const file = path.join(data, 'install-repair.lock');
  await writeFile(file, '');
  await assert.rejects(lockInstallation(data), /REPAIR_LOCK_INVALID/);
  await writeFile(
    path.join(data, 'installation.json'),
    JSON.stringify({ product: 'MetaExam', app: path.dirname(data), data, phase: 'installed' }),
  );
  for (const raw of ['', '{"pi', '{"pid":2147483647,"to', '{"pid":2147483647,"token":"bad']) {
    await writeFile(file, raw);
    await assert.rejects(lockInstallation(data, 'child-token'), /REPAIR_LOCK_INVALID/);
    const unlock = await lockInstallation(data);
    assert.equal(JSON.parse(await readFile(file, 'utf8')).pid, process.pid);
    await unlock();
  }
  assert.equal(
    (await readdir(data)).filter((p) => p.startsWith('install-repair.lock.abandoned-')).length,
    4,
  );
  await writeFile(file, '{"pid":' + process.pid + ',"to');
  await assert.rejects(lockInstallation(data), /REPAIR_ALREADY_RUNNING/);
});

test('安装、备份和服务控制共用互斥，子流程只能继承实际父进程的锁', async () => {
  const data = await mkdtemp(path.join(tmpdir(), 'MetaExam-manager-lock-'));
  try {
    const release = await lockInstallation(data);
    try {
      await assert.rejects(lockInstallation(data), /REPAIR_ALREADY_RUNNING/);
      await assert.rejects(lockInstallation(data, 'invalid'), /REPAIR_LOCK_INVALID/);
      const record = JSON.parse(await readFile(path.join(data, 'install-repair.lock'), 'utf8'));
      const script = `const { lockInstallation } = await import(process.env.LOCK_MODULE); const release = await lockInstallation(process.env.LOCK_DATA, process.env.LOCK_TOKEN); await release();`;
      await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script], {
        windowsHide: true,
        env: {
          ...process.env,
          LOCK_MODULE: pathToFileURL(path.resolve('installer/runtime/operation-lock.mjs')).href,
          LOCK_DATA: data,
          LOCK_TOKEN: record.token,
        },
      });
      assert.equal(
        JSON.parse(await readFile(path.join(data, 'install-repair.lock'), 'utf8')).pid,
        process.pid,
      );
    } finally {
      await release();
    }
    await (
      await lockInstallation(data)
    )();
  } finally {
    if (
      path.dirname(data) === path.resolve(tmpdir()) &&
      path.basename(data).startsWith('MetaExam-manager-lock-')
    )
      await rm(data, { recursive: true, force: true });
  }
});
test('真实维护子进程在普通权限下拒绝读取密码，状态查询不依赖 API', async () => {
  const run = promisify(execFile);
  const invoke = (operation) =>
    new Promise((resolve) => {
      const child = execFile(
        process.execPath,
        ['apps/worker/dist/cli.js', 'manager-desktop'],
        {
          windowsHide: true,
          env: { ...process.env, METAEXAM_CONFIG: 'nonexistent-manager-test-config' },
        },
        (error, stdout, stderr) => resolve({ error, stdout, stderr }),
      );
      child.stdin.end(JSON.stringify({ operation }));
    });
  const elevation = await run(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
    ],
    { windowsHide: true },
  );
  assert.equal(elevation.stdout.trim(), 'False', 'This regression must run without elevation');
  const password = await invoke('password');
  assert.ok(password.error);
  assert.equal(password.stdout, '');
  assert.equal(password.stderr.trim(), 'ADMINISTRATOR_REQUIRED');
  const status = await invoke('status');
  assert.equal(status.error, null);
  assert.equal(JSON.parse(status.stdout).result.length, 3);
});
