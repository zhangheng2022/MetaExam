import { app, BrowserWindow, dialog, ipcMain, powerMonitor, session } from 'electron';
import { link, open, realpath, unlink } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { IssuerHost } from './host';
import { randomUUID } from 'node:crypto';
import type { IssuerRequestPreview } from '@metaexam/contracts';

app.setName('MetaExam.Issuer');
app.setPath(
  'userData',
  app.commandLine.hasSwitch('user-data-dir')
    ? path.resolve(app.commandLine.getSwitchValue('user-data-dir'))
    : path.join(app.getPath('appData'), 'MetaExam.Issuer'),
);
if (!app.requestSingleInstanceLock()) app.quit();
else
  void app.whenReady().then(async () => {
    const root = app.isPackaged
      ? path.dirname(app.getPath('exe'))
      : path.resolve(__dirname, '../../..');
    const host = new IssuerHost(
      path.join(root, app.isPackaged ? 'runtime/node.exe' : '.tools/node/node.exe'),
      app.isPackaged ? path.join(root, 'service/worker.cjs') : path.join(__dirname, 'worker.js'),
      app.getPath('userData'),
    );
    const file = path.resolve(__dirname, '../renderer-dist/index.html'),
      url = pathToFileURL(file).href;
    const window = new BrowserWindow({
      icon: path.resolve(__dirname, '../renderer-dist/brand/icon.ico'),
      width: 1120,
      height: 800,
      minWidth: 380,
      minHeight: 600,
      title: '元考 / MetaExam · 授权签发器',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        devTools: !app.isPackaged,
      },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    session.defaultSession.setPermissionRequestHandler((_web, _permission, callback) =>
      callback(false),
    );
    session.defaultSession.webRequest.onBeforeRequest((details, callback) =>
      callback({
        cancel: !details.url.startsWith('file:') && !details.url.startsWith('devtools:'),
      }),
    );
    let busy = false;
    let pendingRequest: { id: string; raw: string; expires: number } | undefined;
    const lock = () => {
      pendingRequest = undefined;
      host.lock();
    };
    window.webContents.on('input-event', (_event, input) => {
      if (
        host.unlocked &&
        /^(keyDown|rawKeyDown|char|mouseDown|mouseMove|mouseWheel|touchStart|touchMove|pointerDown|gestureScrollUpdate)$/.test(
          input.type,
        )
      )
        host.lastActivity = Date.now();
    });
    async function readFile(title: string, extensions: string[], limit = 65536) {
      const result = await dialog.showOpenDialog(window, {
        title,
        filters: [{ name: title, extensions }],
        properties: ['openFile', 'dontAddToRecent'],
      });
      if (result.canceled || !result.filePaths[0]) throw new Error('CANCELLED');
      const handle = await open(result.filePaths[0], 'r');
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > limit) throw new Error('FILE_TOO_LARGE');
        const buffer = Buffer.alloc(limit + 1);
        let size = 0;
        while (size < buffer.length) {
          const read = await handle.read(buffer, size, buffer.length - size, size);
          if (!read.bytesRead) break;
          size += read.bytesRead;
        }
        if (size > limit) throw new Error('FILE_TOO_LARGE');
        return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size));
      } finally {
        await handle.close();
      }
    }
    async function saveFile(title: string, extension: string, content: string) {
      const result = await dialog.showSaveDialog(window, {
        title,
        defaultPath: `MetaExam-${Date.now()}.${extension}`,
        filters: [{ name: title, extensions: [extension] }],
        properties: ['dontAddToRecent'],
      });
      if (result.canceled || !result.filePath) throw new Error('CANCELLED');
      if (!host.unlocked) throw new Error('LOCKED');
      const target = path.join(
        await realpath(path.dirname(result.filePath)),
        path.basename(result.filePath),
      );
      for (const protectedPath of [app.getPath('userData'), root]) {
        const relative = path.relative(await realpath(protectedPath), target);
        if (!relative || (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)))
          throw new Error('OUTPUT_DIRECTORY_DENIED');
      }
      const temporary = path.join(path.dirname(target), '.metaexam-' + randomUUID() + '.tmp');
      const handle = await open(temporary, 'wx', 0o600);
      try {
        try {
          await handle.writeFile(content, 'utf8');
          await handle.sync();
        } finally {
          await handle.close();
        }
        if (!host.unlocked) throw new Error('LOCKED');
        try {
          await link(temporary, target);
        } catch (error) {
          if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code === 'EEXIST')
            throw error;
          // FAT/exFAT cannot hard-link. File.Move publishes in the same directory
          // without replacing a destination created by another process.
          await new Promise<void>((resolve, reject) => {
            const ps = path.join(
              process.env.SystemRoot ?? 'C:\\Windows',
              'System32/WindowsPowerShell/v1.0/powershell.exe',
            );
            const script = [
              '[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)',
              'try { $paths = ConvertFrom-Json ([Console]::In.ReadToEnd()); [IO.File]::Move($paths[0], $paths[1]); exit 0 }',
              'catch { if ([IO.File]::Exists($paths[1])) { exit 17 }; exit 1 }',
            ].join('\n');
            const processMove = execFile(
              ps,
              ['-NoProfile', '-NonInteractive', '-Command', script],
              { windowsHide: true },
              (cause) => {
                if (!cause) resolve();
                else reject(cause.code === 17 ? new Error('FILE_EXISTS') : cause);
              },
            );
            processMove.stdin?.on('error', () => {});
            processMove.stdin?.end(JSON.stringify([temporary, target]), 'utf8');
          });
        }
      } finally {
        await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        });
      }
    }
    const methods = [
      'status',
      'unlock',
      'lock',
      'snapshot',
      'saveCustomer',
      'importRequest',
      'readRequest',
      'cancelRequest',
      'confirmRequest',
      'confirmFirstIssue',
      'createKey',
      'importTestKey',
      'disableKey',
      'exportTrust',
      'importTrust',
      'importLegacyTrust',
      'setFloor',
      'importHistory',
      'preview',
      'confirm',
      'cancelPreview',
      'exportLicense',
      'changePassword',
      'backup',
      'restore',
      'completeReview',
    ];
    for (const method of methods)
      ipcMain.handle(`issuer:${method}`, async (event, ...args: unknown[]) => {
        if (
          event.sender !== window.webContents ||
          event.senderFrame !== window.webContents.mainFrame ||
          event.senderFrame.url !== url
        )
          return { ok: false, code: 'IPC_DENIED' };
        if (method === 'lock') {
          lock();
          return { ok: true, value: null };
        }
        if (method === 'status') {
          try {
            return {
              ok: true,
              value: { ...((await host.call('status')) as object), unlocked: host.unlocked },
            };
          } catch {
            return { ok: false, code: 'SERVICE_UNAVAILABLE' };
          }
        }
        if (busy) return { ok: false, code: 'OPERATION_BUSY' };
        if (method !== 'unlock' && !host.unlocked) return { ok: false, code: 'LOCKED' };
        busy = true;
        try {
          let value: unknown;
          switch (method) {
            case 'unlock':
              pendingRequest = undefined;
              await host.call('unlock', ...args);
              host.unlocked = true;
              break;
            case 'importRequest':
              value = await host.call(method, await readFile('选择授权申请', ['mreq']), ...args);
              break;
            case 'readRequest': {
              pendingRequest = undefined;
              await host.call('cancelPreview');
              const raw = await readFile('选择授权申请', ['mreq']);
              if (!host.unlocked) throw new Error('LOCKED');
              const summary = await host.call<Omit<IssuerRequestPreview, 'id'>>(
                'describeRequest',
                raw,
              );
              const id = randomUUID();
              pendingRequest = { id, raw, expires: Date.now() + 600000 };
              value = { ...summary, id };
              break;
            }
            case 'cancelRequest':
              pendingRequest = undefined;
              break;
            case 'confirmRequest': {
              const selected = pendingRequest;
              if (!selected || selected.id !== args[0] || selected.expires <= Date.now())
                throw new Error('REQUEST_PREVIEW_EXPIRED');
              value = await host.call('confirmRequest', selected.raw, args[1]);
              pendingRequest = undefined;
              break;
            }
            case 'importTestKey':
              value = await host.call(
                method,
                await readFile('选择测试私钥', ['pem']),
                await readFile('选择匹配的测试公钥', ['json']),
              );
              break;
            case 'importTrust':
              value = await host.call(method, await readFile('选择客户包信任清单', ['json']));
              break;
            case 'importLegacyTrust':
              value = await host.call(
                method,
                await readFile('选择旧测试包 public-keys.json', ['json']),
                ...args,
              );
              break;
            case 'importHistory':
              value = await host.call(method, await readFile('选择历史授权', ['mlic']));
              break;
            case 'exportTrust': {
              const trust = await host.call<{ keys: { kid: string; publicKey: string }[] }>(
                method,
                ...args,
              );
              await saveFile('导出客户包信任清单', 'json', JSON.stringify(trust, null, 2));
              await saveFile(
                '导出可信公钥',
                'json',
                JSON.stringify(
                  Object.fromEntries(trust.keys.map((k) => [k.kid, k.publicKey])),
                  null,
                  2,
                ),
              );
              break;
            }
            case 'exportLicense':
              await saveFile('导出授权文件', 'mlic', await host.call<string>('license', ...args));
              await host.call('exported', ...args);
              break;
            case 'backup':
              await saveFile('导出加密备份', 'missuer', await host.call<string>('backup', ...args));
              break;
            case 'restore':
              pendingRequest = undefined;
              value = await host.call(
                'restore',
                await readFile('选择加密备份', ['missuer'], 180_000_000),
                ...args,
              );
              break;
            default:
              value = await host.call(method, ...args);
          }
          return { ok: true, value: value ?? null };
        } catch (error) {
          const message = error instanceof Error ? error.message : '';
          const code =
            (error as NodeJS.ErrnoException).code === 'EEXIST'
              ? 'FILE_EXISTS'
              : /^[A-Z_]{3,64}$/.test(message)
                ? message
                : 'OPERATION_FAILED';
          return { ok: false, code };
        } finally {
          busy = false;
        }
      });
    const idle = setInterval(() => {
      if (host.unlocked && Date.now() - host.lastActivity >= 600000) lock();
    }, 1000);
    powerMonitor.on('lock-screen', lock);
    powerMonitor.on('suspend', lock);
    app.on('before-quit', () => {
      clearInterval(idle);
      lock();
    });
    app.on('second-instance', () => {
      window.show();
      window.focus();
    });
    await window.loadFile(file);
  });
app.on('window-all-closed', () => app.quit());
