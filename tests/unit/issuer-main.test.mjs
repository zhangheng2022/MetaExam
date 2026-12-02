import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, vi } from 'vitest';
import { IssuerHost } from '../../apps/issuer/src/host';
import { mkdtemp } from '../support/directories.mts';

test('签发主进程按窗口输入延长解锁时间，完整写出备份并保留已存在的目标', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'MetaExam-issuer-main-'));
  const home = path.join(root, 'ledger');
  const output = path.join(root, '台账备份.missuer');
  const electron = createRequire(path.resolve('apps/issuer/package.json')).resolve('electron');
  const app = Object.assign(new EventEmitter(), {
    isPackaged: false,
    setName() {},
    setPath() {},
    getPath: () => home,
    commandLine: { hasSwitch: () => true, getSwitchValue: () => home },
    requestSingleInstanceLock: () => true,
    whenReady: async () => {},
  });
  const webContents = Object.assign(new EventEmitter(), {
    mainFrame: { url: '' },
    setWindowOpenHandler() {},
  });
  const handlers = new Map();
  const powerMonitor = new EventEmitter();
  const invoke = (method, ...args) =>
    handlers.get('issuer:' + method)(
      { sender: webContents, senderFrame: webContents.mainFrame },
      ...args,
    );
  vi.doMock(electron, () => ({
    app,
    powerMonitor,
    BrowserWindow: class {
      webContents = webContents;
      async loadFile(file) {
        this.webContents.mainFrame.url = pathToFileURL(file).href;
      }
    },
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    dialog: { showSaveDialog: async () => ({ canceled: false, filePath: output }) },
    session: {
      defaultSession: { setPermissionRequestHandler() {}, webRequest: { onBeforeRequest() {} } },
    },
  }));
  // The production main is loaded from source; its fork still needs the compiled Node worker.
  vi.doMock('../../apps/issuer/src/host', () => ({
    IssuerHost: class extends IssuerHost {
      constructor(node, _worker, directory) {
        super(node, path.resolve('apps/issuer/dist/worker.js'), directory);
      }
    },
  }));
  try {
    await mkdir(home);
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    await import('../../apps/issuer/src/main');
    await vi.dynamicImportSettled();
    const password = '测试签发主进程独立口令-2026';
    assert.deepEqual(await invoke('backup', password), { ok: false, code: 'LOCKED' });
    assert.equal((await invoke('unlock', password)).ok, true);
    assert.equal((await invoke('backup', password)).ok, true);
    const exported = await readFile(output, 'utf8');
    assert.equal(JSON.parse(exported).kdf, 'scrypt');
    assert.deepEqual(await invoke('backup', password), { ok: false, code: 'FILE_EXISTS' });
    assert.equal(await readFile(output, 'utf8'), exported);
    assert.deepEqual((await readdir(root)).sort(), [path.basename(output), 'ledger'].sort());

    vi.setSystemTime(Date.now() + 9 * 60_000);
    webContents.emit('input-event', {}, { type: 'keyDown' });
    vi.setSystemTime(Date.now() + 2 * 60_000);
    vi.advanceTimersByTime(1000);
    assert.equal((await invoke('status')).value.unlocked, true);
    vi.setSystemTime(Date.now() + 8 * 60_000);
    vi.advanceTimersByTime(1000);
    assert.equal((await invoke('status')).value.unlocked, false);
    assert.equal((await invoke('unlock', password)).ok, true);
    powerMonitor.emit('suspend');
    assert.equal((await invoke('status')).value.unlocked, false);
  } finally {
    app.emit('before-quit');
    vi.useRealTimers();
    vi.doUnmock(electron);
    vi.doUnmock('../../apps/issuer/src/host');
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 40 });
  }
});
