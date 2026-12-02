import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test, vi } from 'vitest';

test('管理器允许长时间备份完成并接收服务恢复阶段', async () => {
  const electron = createRequire(path.resolve('apps/desktop/package.json')).resolve('electron');
  vi.doMock(electron, () => ({
    app: { isPackaged: false },
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: ['fixture-backup'] }) },
  }));
  // Keep Node's actual process completion, timeout and stream behavior. Scale the
  // hypothetical wall-clock deadline down so a slow child can exercise it in CI.
  const workflow = `
    let input = '';
    process.stdin.on('data', chunk => input += chunk);
    process.stdin.on('end', () => {
      const { operation } = JSON.parse(input);
      if (operation === 'preflight-create') return console.log(JSON.stringify({ result: {} }));
      console.log(JSON.stringify({ progress: 'backup' }));
      setTimeout(() => {
        console.log(JSON.stringify({ progress: 'start-api' }));
        console.log(JSON.stringify({ progress: 'health' }));
        console.log(JSON.stringify({ result: { id: 'completed' } }));
      }, 200);
    });
  `;
  let workflowLaunches = 0;
  vi.doMock('node:child_process', () => ({
    execFile(program, args, options, callback) {
      if (program.endsWith('powershell.exe'))
        return execFile(process.execPath, ['-p', '"True"'], options, callback);
      assert.equal(args.at(-1), 'backup-workflow-desktop');
      const preflight = ++workflowLaunches === 1;
      return execFile(
        process.execPath,
        ['-e', workflow],
        {
          ...options,
          timeout: preflight ? options.timeout : (options.timeout ?? 0) / 60000,
        },
        callback,
      );
    },
  }));
  try {
    const { createBackupOperations } = await import('../../apps/desktop/src/backup-maintenance');
    const progress = [];
    const operations = createBackupOperations(
      {
        isDestroyed: () => false,
        webContents: { send: (_channel, step) => progress.push(step) },
      },
      (action) => action(),
    );
    const preview = await operations.create();
    assert.equal(preview.status, 'success');
    const result = await operations.confirmCreate(preview.value.previewId);
    assert.deepEqual(result, { status: 'success', value: { id: 'completed' } });
    assert.deepEqual(progress, ['backup', 'start-api', 'health']);
  } finally {
    vi.doUnmock(electron);
    vi.doUnmock('node:child_process');
  }
});
