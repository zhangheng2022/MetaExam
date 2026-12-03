import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, vi } from 'vitest';
import { prepareKey } from '../../provider/prepare-key.mjs';
import { machineCode, verifyActivation } from '../../packages/domain/dist/index.js';
import { mkdtemp } from '../support/directories.mts';

test('签发主进程仅接受本窗口、限长输入和最近一次签发结果', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'MetaExam-issuer-main-'));
  const home = path.join(root, 'portable');
  const clipboard = { writeText: vi.fn() };
  const electron = createRequire(path.resolve('apps/issuer/package.json')).resolve('electron');
  const app = Object.assign(new EventEmitter(), {
    isPackaged: true,
    setName() {},
    setPath() {},
    getPath: (key) => (key === 'exe' ? path.join(home, 'MetaExam.Issuer.exe') : home),
    commandLine: { hasSwitch: () => true, getSwitchValue: () => home },
    requestSingleInstanceLock: () => true,
    whenReady: async () => {},
  });
  const webContents = Object.assign(new EventEmitter(), {
    mainFrame: { url: '' },
    setWindowOpenHandler() {},
  });
  const handlers = new Map();
  const invoke = (method, ...args) =>
    handlers.get('issuer:' + method)(
      { sender: webContents, senderFrame: webContents.mainFrame },
      ...args,
    );
  vi.doMock(electron, () => ({
    app,
    clipboard,
    BrowserWindow: class {
      webContents = webContents;
      async loadFile(file) {
        this.webContents.mainFrame.url = pathToFileURL(file).href;
      }
    },
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    session: {
      defaultSession: { setPermissionRequestHandler() {}, webRequest: { onBeforeRequest() {} } },
    },
  }));
  // Resolve the real Node runtime and compiled worker while keeping the key in a temporary directory.
  const { execFile } = await import('node:child_process');
  vi.doMock('node:child_process', () => ({
    execFile: (node, [worker], options, done) => {
      assert.equal(node, path.join(home, 'runtime/node.exe'));
      assert.equal(worker, path.join(home, 'service/worker.cjs'));
      assert.equal(options.cwd, home);
      return execFile(
        process.execPath,
        [path.resolve('apps/issuer/dist/activation-worker.js')],
        options,
        done,
      );
    },
  }));
  try {
    prepareKey(home, '0.0.1');
    const file = path.join(home, 'signing-key.json');
    const keyBytes = await readFile(file);
    const [trust] = JSON.parse(await readFile(path.join(home, 'production-trust.json'))).keys;
    const sample = machineCode('machine-guid', ['main-test']);
    await import('../../apps/issuer/src/main');
    await vi.dynamicImportSettled();
    assert.deepEqual([...handlers.keys()].sort(), ['issuer:copy', 'issuer:sign']);
    const foreign = { sender: {}, senderFrame: webContents.mainFrame };
    const frame = { sender: webContents, senderFrame: { url: webContents.mainFrame.url } };
    for (const source of [foreign, frame]) {
      assert.deepEqual(await handlers.get('issuer:sign')(source, sample), {
        error: 'BAD_MACHINE_CODE',
      });
      assert.equal(await handlers.get('issuer:copy')(source, 'fake'), false);
    }
    assert.equal(await invoke('copy', 'fake'), false);
    assert.deepEqual(await invoke('sign', 42), { error: 'BAD_MACHINE_CODE' });
    assert.deepEqual(await invoke('sign', 'x'.repeat(2049)), { error: 'BAD_MACHINE_CODE' });
    assert.deepEqual(await invoke('sign', 'wrong code'), { error: 'BAD_MACHINE_CODE' });
    const { code } = await invoke('sign', sample);
    assert.equal(verifyActivation(code, new Map([[trust.kid, trust.publicKey]]), sample), code);
    assert.equal(await invoke('copy', code + 'x'), false);
    assert.equal(await invoke('copy', code), true);
    assert.deepEqual(clipboard.writeText.mock.calls, [[code]]);
    assert.deepEqual(await invoke('sign', sample), { code });
    await writeFile(file, '{}');
    assert.deepEqual(await invoke('sign', sample), { error: 'INVALID_SIGNING_KEY' });
    assert.equal(await invoke('copy', code), false);
    await rm(file);
    assert.deepEqual(await invoke('sign', sample), { error: 'KEY_MISSING' });
    await writeFile(file, keyBytes);
    assert.deepEqual(await invoke('sign', sample), { code });
    assert.deepEqual((await readdir(home)).sort(), ['production-trust.json', 'signing-key.json']);
  } finally {
    vi.doUnmock(electron);
    vi.doUnmock('node:child_process');
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 40 });
  }
});
