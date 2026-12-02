import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { controlServices, type ServicePlatform } from '../../apps/worker/src/service-control';
import { runWindowsPowerShell } from '../../apps/worker/src/windows-powershell';
import {
  ManagerOperations,
  type ManagerDependencies,
} from '../../apps/desktop/src/manager-operations';

test('真实 PowerShell 使用 UTF-8 返回中文安装路径，不依赖系统代码页', async () => {
  // Synthetic inventory only: never install or control development-machine services.
  const output = await runWindowsPowerShell(
    "ConvertTo-Json -Compress -InputObject @{ CodePage=[Console]::OutputEncoding.CodePage; Services=@('MetaExam.Postgres','MetaExam.Api','MetaExam.Worker') | ForEach-Object { @{ Name=$_; PathName=('\"D:\\元考 系统\\services\\'+$_+'.exe\"'); StartName=('NT SERVICE\\'+$_) } } }",
  );
  const inventory = JSON.parse(output) as {
    CodePage: number;
    Services: { Name: string; PathName: string; StartName: string }[];
  };
  assert.equal(inventory.CodePage, 65001);
  assert.equal(inventory.Services.length, 3);
  for (const row of inventory.Services) {
    assert.equal(row.PathName, `"D:\\元考 系统\\services\\${row.Name}.exe"`);
    assert.equal(row.StartName, `NT SERVICE\\${row.Name}`);
  }
  await assert.rejects(runWindowsPowerShell("throw 'SYNTHETIC_QUERY_FAILURE'"));
});

test('整套服务依赖顺序、健康检查与中途失败', async () => {
  const calls: string[] = [];
  const platform: ServicePlatform = {
    validate: async () => {
      calls.push('validate');
    },
    change: async (name, action) => {
      calls.push(action + ':' + name);
    },
    databaseReady: async () => {
      calls.push('db-ready');
    },
    healthy: async () => {
      calls.push('healthy');
    },
    progress: () => {},
  };
  await controlServices('restart', platform);
  assert.deepEqual(calls, [
    'validate',
    'stop:MetaExam.Worker',
    'stop:MetaExam.Api',
    'stop:MetaExam.Postgres',
    'start:MetaExam.Postgres',
    'db-ready',
    'start:MetaExam.Api',
    'start:MetaExam.Worker',
    'healthy',
  ]);
  calls.length = 0;
  await assert.rejects(
    controlServices('restart', {
      ...platform,
      change: async (name) => {
        calls.push(name);
        throw new Error('timeout');
      },
    }),
    /timeout/,
  );
  assert.deepEqual(calls, ['validate', 'MetaExam.Worker']);
  calls.length = 0;
  await assert.rejects(
    controlServices('start', {
      ...platform,
      validate: async () => {
        throw new Error('ownership');
      },
    }),
    /ownership/,
  );
  assert.deepEqual(calls, []);
});

function fixture() {
  let clipboard = '';
  const calls: string[] = [];
  const dependencies: ManagerDependencies = {
    supported: true,
    addresses: () => [{ id: 'local', label: '本机', url: 'http://127.0.0.1:3000/login' }],
    run: async <T>(operation: string) => {
      calls.push(operation);
      return (operation === 'password' ? 'temporary-test-password' : []) as T;
    },
    confirm: async () => true,
    progress: () => {},
    readClipboard: () => clipboard,
    writeClipboard: (value) => {
      clipboard = value;
    },
  };
  return { calls, dependencies, manager: new ManagerOperations(dependencies) };
}
test('密码每次重新鉴权，剪贴板仅清除本次内容', async () => {
  const { manager, calls, dependencies } = fixture();
  await manager.showPassword();
  await manager.copyPassword();
  assert.deepEqual(calls, ['password', 'password']);
  await manager.clearClipboard();
  assert.equal(dependencies.readClipboard(), '');
  await manager.copyPassword();
  dependencies.writeClipboard('later-user-copy');
  await manager.clearClipboard();
  assert.equal(dependencies.readClipboard(), 'later-user-copy');
  dependencies.run = async () => {
    throw new Error('ADMINISTRATOR_REQUIRED');
  };
  await assert.rejects(manager.showPassword(), /ADMINISTRATOR_REQUIRED/);
  await assert.rejects(manager.copyPassword(), /ADMINISTRATOR_REQUIRED/);
});

test('剪贴板定时清理、连续复制及读取失败均不遗留比较密钥', async () => {
  vi.useFakeTimers();
  const { manager, dependencies } = fixture();
  try {
    await manager.copyPassword();
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => assert.equal(dependencies.readClipboard(), ''));
    await Promise.all([manager.copyPassword(), manager.copyPassword()]);
    dependencies.writeClipboard('user-copy');
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(dependencies.readClipboard(), 'user-copy');
    await manager.copyPassword();
    const read = dependencies.readClipboard;
    dependencies.readClipboard = () => {
      throw new Error('READ_FAILED');
    };
    await assert.rejects(manager.clearClipboard(), /READ_FAILED/);
    dependencies.readClipboard = read;
    dependencies.writeClipboard('user-copy');
    await manager.clearClipboard();
    assert.equal(dependencies.readClipboard(), 'user-copy');
  } finally {
    await manager.clearClipboard();
    vi.useRealTimers();
  }
});

test('密码比较的异步派生期间用户复制新内容时不清除剪贴板', async () => {
  const { manager, dependencies } = fixture();
  await manager.copyPassword();
  const read = dependencies.readClipboard;
  let first = true;
  dependencies.readClipboard = async () => {
    const value = await read();
    if (first) {
      first = false;
      dependencies.writeClipboard('new-user-value');
    }
    return value;
  };
  await manager.clearClipboard();
  assert.equal(read(), 'new-user-value');
});
test('剪贴板写入失败后仍能重新复制和清理', async () => {
  const { manager, dependencies } = fixture();
  const write = dependencies.writeClipboard;
  dependencies.writeClipboard = async () => {
    throw new Error('WRITE_FAILED');
  };
  await assert.rejects(manager.copyPassword(), /WRITE_FAILED/);
  dependencies.writeClipboard = write;
  await manager.copyPassword();
  await manager.clearClipboard();
  assert.equal(dependencies.readClipboard(), '');
});
test('服务操作取消、权限拒绝、重复操作及固定地址校验', async () => {
  const { manager, dependencies, calls } = fixture();
  dependencies.confirm = async () => false;
  assert.deepEqual(await manager.control('stop'), { cancelled: true });
  assert.deepEqual(calls, ['database']);
  await assert.rejects(manager.control('arbitrary'), /INVALID_REQUEST/);
  await assert.rejects(manager.copyAddress('https://evil.test'), /INVALID_REQUEST/);
  dependencies.confirm = async () => true;
  let finish!: () => void;
  dependencies.run = <T>() =>
    new Promise<T>((resolve) => {
      finish = () => resolve(null as T);
    });
  const first = manager.control('stop');
  await assert.rejects(manager.control('start'), /OPERATION_BUSY/);
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  finish();
  await first;
  dependencies.supported = false;
  await assert.rejects(manager.control('start'), /SERVICES_UNSUPPORTED/);
});

test('服务运行但 API 不可用时明确标记未确认就绪', async () => {
  const { manager, dependencies } = fixture();
  dependencies.run = async <T>() =>
    [
      { name: 'MetaExam.Api', state: 'running' },
      { name: 'MetaExam.Postgres', state: 'stopped' },
    ] as T;
  dependencies.health = async () => {
    throw new Error('offline');
  };
  assert.deepEqual(
    (await manager.connections()).services.map((service) => service.state),
    ['unready', 'stopped'],
  );
});
