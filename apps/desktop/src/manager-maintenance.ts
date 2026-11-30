import { app, clipboard, dialog, net, type BrowserWindow } from 'electron';
import { execFile } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { ManagerOperations } from './manager-operations';

export function createManagerOperations(
  window: BrowserWindow,
  endpoint: () => string,
  businessAddress: () => string,
  nativeDialog: <T>(action: () => Promise<T>) => Promise<T>,
) {
  const root = app.isPackaged
    ? path.resolve(path.dirname(app.getPath('exe')), '..')
    : path.resolve(__dirname, '../../..');
  return new ManagerOperations({
    supported: app.isPackaged && process.platform === 'win32',
    health: async () => {
      const response = await net.fetch(endpoint() + '/api/v1/system/status', {
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(2500),
      });
      const text = await response.text();
      if (!response.ok || text.length > 16384) throw new Error('SERVICE_HEALTH_FAILED');
      const status = JSON.parse(text) as { product?: string; database?: string; worker?: string };
      if (status.product !== 'MetaExam') throw new Error('SERVICE_HEALTH_FAILED');
      return {
        api: status.database === 'ready',
        database: status.database === 'ready',
        worker: status.worker === 'online',
      };
    },
    addresses: () => {
      const addresses = [{ id: 'local', label: '本机访问', url: businessAddress() }];
      for (const [name, interfaces] of Object.entries(networkInterfaces())) {
        for (const address of interfaces ?? []) {
          if (
            address.family !== 'IPv4' ||
            address.internal ||
            address.address.startsWith('169.254.')
          )
            continue;
          const url = new URL(app.isPackaged ? endpoint() + '/login' : businessAddress());
          url.hostname = address.address;
          addresses.push({ id: name + ':' + address.address, label: name, url: url.href });
        }
      }
      return addresses;
    },
    run: <T>(operation: string, progress?: (step: string) => void) =>
      new Promise<T>((resolve, reject) => {
        let buffer = '',
          total = 0;
        let result: T;
        let received = false;
        const child = execFile(
          path.join(root, app.isPackaged ? 'runtime/node.exe' : '.tools/node/node.exe'),
          [
            path.join(root, app.isPackaged ? 'server/cli.cjs' : 'apps/worker/dist/cli.js'),
            'manager-desktop',
          ],
          {
            windowsHide: true,
            timeout: 600000,
            maxBuffer: 32768,
            encoding: 'utf8',
            env: {
              ...process.env,
              METAEXAM_PARENT_LOCK_TOKEN: '',
              METAEXAM_CONFIG:
                process.env.METAEXAM_CONFIG ??
                path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'MetaExam/config.json'),
              ...(app.isPackaged ? { METAEXAM_INSTALL_ROOT: root } : { METAEXAM_INSTALL_ROOT: '' }),
            },
          },
          (error, _stdout, stderr) => {
            if (error || !received) {
              const code = stderr.trim();
              reject(new Error(/^[A-Z_]{1,64}$/.test(code) ? code : 'MANAGER_OPERATION_FAILED'));
            } else resolve(result);
          },
        );
        child.stdout?.on('data', (chunk: string) => {
          total += chunk.length;
          if (total > 32768) {
            child.kill();
            return;
          }
          buffer += chunk;
          let newline: number;
          while ((newline = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, newline);
            buffer = buffer.slice(newline + 1);
            try {
              const message = JSON.parse(line) as { progress?: unknown; result?: T };
              if (
                typeof message.progress === 'string' &&
                /^(complete|health|(start|stop):MetaExam\.(Api|Worker|Postgres))$/.test(
                  message.progress,
                )
              )
                progress?.(message.progress);
              if ('result' in message) {
                result = message.result as T;
                received = true;
              }
            } catch {
              child.kill();
            }
          }
        });
        child.stdin?.on('error', () => {});
        child.stdin?.end(JSON.stringify({ operation }));
      }),
    confirm: (action) =>
      nativeDialog(
        async () =>
          (
            await dialog.showMessageBox(window, {
              type: 'warning',
              title: action === 'stop' ? '停止全部服务' : '重启全部服务',
              message:
                '此操作会中断考试访问，包括正在进行的考试。尚未保存的答案可能丢失，考试计时不会暂停。',
              detail: '即使无法确认当前考试状态，也将按您的选择执行。',
              buttons: ['取消', action === 'stop' ? '确认停止' : '确认重启'],
              defaultId: 0,
              cancelId: 0,
            })
          ).response === 1,
      ),
    progress: (step) => {
      if (!window.isDestroyed()) window.webContents.send('manager:progress', step);
    },
    readClipboard: () => clipboard.readText(),
    writeClipboard: (value) => clipboard.writeText(value),
  });
}
