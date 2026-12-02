import { installedConfigPath } from './installation-paths';
import { app, dialog, type BrowserWindow } from 'electron';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { BackupOperations } from './backup-operations';

export function createBackupOperations(
  window: BrowserWindow,
  nativeDialog: <T>(action: () => Promise<T>) => Promise<T>,
) {
  const root = app.isPackaged
    ? path.resolve(path.dirname(app.getPath('exe')), '..')
    : path.resolve(__dirname, '../../..');
  return new BackupOperations({
    authorize: () =>
      new Promise<void>((resolve, reject) => {
        execFile(
          path.join(
            process.env.SystemRoot ?? 'C:\\Windows',
            'System32/WindowsPowerShell/v1.0/powershell.exe',
          ),
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            '[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
          ],
          { windowsHide: true, timeout: 10000, encoding: 'utf8' },
          (error, stdout) =>
            !error && stdout.trim() === 'True'
              ? resolve()
              : reject(new Error('ADMINISTRATOR_REQUIRED')),
        );
      }),
    choose: async (operation) => {
      const result = await nativeDialog(() =>
        dialog.showOpenDialog(window, {
          title: operation === 'create' ? '选择备份保存位置' : '选择 MetaExam 备份文件夹',
          properties: ['openDirectory', 'dontAddToRecent'],
        }),
      );
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    run: <T>(input: object) =>
      new Promise<T>((resolve, reject) => {
        let buffer = '',
          received = false;
        let result: T;
        const unknown =
          'operation' in input && ['restore', 'recover'].includes(String(input.operation))
            ? 'RESTORE_RESULT_UNKNOWN'
            : 'BACKUP_FAILED';
        const child = execFile(
          path.join(root, app.isPackaged ? 'runtime/node.exe' : '.tools/node/node.exe'),
          [
            path.join(root, app.isPackaged ? 'server/cli.cjs' : 'apps/worker/dist/cli.js'),
            'backup-workflow-desktop',
          ],
          {
            windowsHide: true,
            // The workflow owns stage deadlines, compensation and service restart.
            maxBuffer: 32768,
            encoding: 'utf8',
            env: {
              ...process.env,
              METAEXAM_PARENT_LOCK_TOKEN: '',
              METAEXAM_CONFIG: installedConfigPath(root),
              METAEXAM_INSTALL_ROOT: app.isPackaged ? root : '',
            },
          },
          (error, _stdout, stderr) => {
            if (error) {
              const code = stderr.trim();
              reject(
                new Error(/^[A-Z_]+$/.test(code) && code !== 'BACKUP_FAILED' ? code : unknown),
              );
              return;
            }
            if (received) resolve(result);
            else reject(new Error(unknown));
          },
        );
        child.stdout?.on('data', (chunk: string) => {
          buffer += chunk;
          let newline: number;
          while ((newline = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, newline);
            buffer = buffer.slice(newline + 1);
            try {
              const value = JSON.parse(line) as { progress?: unknown; result?: T };
              if (
                typeof value.progress === 'string' &&
                /^(preflight|stop-worker|stop-api|backup|restore|start-api|start-worker|health|complete)$/.test(
                  value.progress,
                ) &&
                !window.isDestroyed()
              )
                window.webContents.send('backup:progress', value.progress);
              if ('result' in value) {
                result = value.result as T;
                received = true;
              }
            } catch {
              reject(new Error(unknown));
            }
          }
        });
        child.stdin?.on('error', () => {});
        child.stdin?.end(JSON.stringify(input));
      }),
  });
}
