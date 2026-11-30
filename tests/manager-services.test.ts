import assert from 'node:assert/strict';
import { test } from 'node:test';
import { controlServices, type ServicePlatform } from '../apps/worker/src/service-control';
import {
  ManagerOperations,
  type ManagerDependencies,
} from '../apps/desktop/src/manager-operations';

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
