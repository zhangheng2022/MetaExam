import { app, BrowserWindow, clipboard, ipcMain, session } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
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
    const file = path.resolve(__dirname, '../renderer-dist/index.html'),
      url = pathToFileURL(file).href;
    const window = new BrowserWindow({
      icon: path.resolve(__dirname, '../renderer-dist/brand/icon.ico'),
      width: 620,
      height: 480,
      minWidth: 380,
      minHeight: 380,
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

    let last = '';
    const allowed = (event: Electron.IpcMainInvokeEvent) =>
      event.sender === window.webContents &&
      event.senderFrame === window.webContents.mainFrame &&
      event.senderFrame?.url === url;
    ipcMain.handle('issuer:sign', async (event, input: unknown) => {
      if (!allowed(event) || typeof input !== 'string' || input.length > 2048)
        return { error: 'BAD_MACHINE_CODE' };
      last = '';
      return new Promise((resolve) => {
        const child = execFile(
          path.join(root, app.isPackaged ? 'runtime/node.exe' : '.tools/node/node.exe'),
          [
            app.isPackaged
              ? path.join(root, 'service/worker.cjs')
              : path.join(__dirname, 'activation-worker.js'),
          ],
          {
            cwd: app.isPackaged ? root : app.getPath('userData'),
            windowsHide: true,
            timeout: 10000,
            maxBuffer: 4096,
          },
          (err, out, stderr) => {
            if (err) {
              const code = stderr.trim();
              resolve({
                error: ['KEY_MISSING', 'BAD_MACHINE_CODE', 'INVALID_SIGNING_KEY'].includes(code)
                  ? code
                  : 'SIGN_FAILED',
              });
              return;
            }
            last = out.trim();
            resolve({ code: last });
          },
        );
        child.stdin?.on('error', () => {});
        child.stdin?.end(input);
      });
    });
    ipcMain.handle('issuer:copy', (event, code: unknown) => {
      if (!allowed(event) || !last || last !== code) return false;
      clipboard.writeText(last);
      return true;
    });
    app.on('second-instance', () => {
      window.show();
      window.focus();
    });
    await window.loadFile(file);
  });
app.on('window-all-closed', () => app.quit());
