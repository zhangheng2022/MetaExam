import { expect, test } from 'vitest';
import { registerCleanup, withResources, ResourceScope } from '../support/resources.mts';
import { spawn } from '../support/processes.mts';
import { mkdtemp, mkdtempSync } from '../support/directories.mts';
import { createServer } from '../support/servers.mts';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('资源按逆序清理，业务失败和清理失败均保留', async () => {
  const calls: number[] = [];
  await expect(
    withResources(async () => {
      registerCleanup(() => {
        calls.push(1);
      });
      registerCleanup(() => {
        calls.push(2);
        throw new Error('cleanup');
      });
      throw new Error('business');
    }),
  ).rejects.toThrow('TEST_AND_CLEANUP_FAILED');
  expect(calls).toEqual([2, 1]);
});

test('中途失败终止本场景启动的子进程', async () => {
  let child: ReturnType<typeof spawn> | undefined;
  await expect(
    withResources(async () => {
      child = spawn(process.execPath, ['--eval', 'setInterval(()=>{},1000)'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      throw new Error('synthetic body failure');
    }),
  ).rejects.toThrow('synthetic body failure');
  expect(child?.exitCode !== null || child?.signalCode !== null).toBe(true);
});

test('异常结束回收临时目录并关闭监听端口', async () => {
  const directories: string[] = [];
  let server: ReturnType<typeof createServer> | undefined;
  await expect(
    withResources(async () => {
      directories.push(mkdtempSync(path.join(tmpdir(), 'MetaExam-resource-sync-')));
      directories.push(await mkdtemp(path.join(tmpdir(), 'MetaExam-resource-async-')));
      server = createServer();
      await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
      throw new Error('synthetic resource failure');
    }),
  ).rejects.toThrow('synthetic resource failure');
  expect(directories.some((directory) => existsSync(directory))).toBe(false);
  expect(server?.listening).toBe(false);
});

test('两个并发场景的清理相互隔离，关闭幂等且拒绝迟到资源', async () => {
  const calls: string[] = [];
  await Promise.all(
    ['a', 'b'].map((id) =>
      withResources(async () => {
        registerCleanup(() => {
          calls.push(id);
        });
        await Promise.resolve();
        return id;
      }),
    ),
  );
  expect(calls.sort()).toEqual(['a', 'b']);
  const scope = new ResourceScope();
  await scope.close();
  await scope.close();
  expect(() => scope.defer(() => {})).toThrow('TEST_RESOURCE_SCOPE_CLOSED');
});
