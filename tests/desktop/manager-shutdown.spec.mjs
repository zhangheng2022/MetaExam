import { launchElectron } from '../support/browsers.mts';
import { withResources } from '../support/playwright.mts';
import { test } from '../support/playwright.mts';
import assert from 'node:assert/strict';
import { mkdtemp } from '../support/directories.mts';
import { cp, rename, mkdir, writeFile, rm } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from '../support/processes.mts';

import { closeInstalledManager } from '../../installer/runtime/manager-shutdown.mjs';
import { run } from '../../installer/runtime/upgrade-windows.mjs';
import { managerRuntimeFixture } from '../support/manager-runtime-fixture.mjs';

test('manager-shutdown：完整业务流程与失败保护', async () => {
  return withResources(async () => {
    // Windows CI can supply an 8.3 TEMP alias; CIM reports canonical executable
    // paths. Keep the test installation path canonical just like the Inno target.
    const root = realpathSync.native(await mkdtemp(path.join(tmpdir(), 'MetaExam-manager-exit-')));
    const app = path.join(root, 'app');
    const exe = path.join(app, 'manager/MetaExam.Manager.exe');
    let desktop;
    const sentinel = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      windowsHide: true,
      stdio: 'ignore',
    });
    try {
      await mkdir(app);
      await cp('apps/desktop/node_modules/electron/dist', path.join(app, 'manager'), {
        recursive: true,
      });
      await rename(path.join(app, 'manager/electron.exe'), exe);
      const config = path.join(root, 'config.json');
      await writeFile(config, JSON.stringify({ api: { port: 1 } }));
      desktop = await launchElectron({
        executablePath: exe,
        args: [
          path.resolve('tests/fixtures/manager-services-entry.mjs'),
          '--user-data-dir=' + path.join(root, 'profile'),
        ],
        env: { ...process.env, METAEXAM_CONFIG: config, METAEXAM_DESKTOP_SMOKE: '' },
      });
      const page = await desktop.firstWindow();
      await page.getByRole('button', { name: '后台运行', exact: true }).waitFor();
      // Verify that only the fixed executable in this installation is registered.
      const other = path.join(root, 'other');
      await mkdir(other);
      await closeInstalledManager(other, run);
      assert.equal(
        await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
        1,
      );
      await desktop.evaluate(({ BrowserWindow }) => {
        globalThis.exitQueries = 0;
        BrowserWindow.getAllWindows()[0].on('query-session-end', () => globalThis.exitQueries++);
        globalThis.heldOperation = globalThis.managerLifecycle.run(
          () =>
            new Promise((resolve) => {
              globalThis.releaseOperation = resolve;
            }),
        );
      });
      await assert.rejects(closeInstalledManager(app, run), /MANAGER_EXIT_UNAVAILABLE/);
      assert.ok(
        await desktop.evaluate(() => globalThis.exitQueries > 0),
        'real Restart Manager queried the window',
      );
      await desktop.evaluate(async () => {
        globalThis.releaseOperation();
        await globalThis.heldOperation;
        globalThis.heldDialog = globalThis.managerLifecycle.nativeDialog(
          () =>
            new Promise((resolve) => {
              globalThis.releaseDialog = resolve;
            }),
        );
      });
      await assert.rejects(closeInstalledManager(app, run), /MANAGER_EXIT_UNAVAILABLE/);
      await desktop.evaluate(async () => {
        globalThis.releaseDialog();
        await globalThis.heldDialog;
      });
      await desktop.evaluate(async (_electron, node) => {
        const { spawn } = process.getBuiltinModule('node:child_process');
        globalThis.maintenanceChild = spawn(node, ['-e', 'setInterval(() => {}, 1000)'], {
          windowsHide: true,
          stdio: 'ignore',
        });
      }, path.resolve('.tools/node/node.exe'));
      await assert.rejects(closeInstalledManager(app, run), /MANAGER_EXIT_UNAVAILABLE/);
      assert.equal(await desktop.evaluate(() => globalThis.maintenanceChild.exitCode), null);
      await desktop.evaluate(async () => {
        const { once } = process.getBuiltinModule('node:events');
        const exited = once(globalThis.maintenanceChild, 'exit');
        globalThis.maintenanceChild.kill();
        await exited;
      });
      await page.getByRole('button', { name: '后台运行', exact: true }).click();
      const closed = desktop.waitForEvent('close');
      await closeInstalledManager(app, run);
      await closed;
      desktop = undefined;
      assert.equal(sentinel.exitCode, null, 'unrelated ordinary process survives');
      await closeInstalledManager(app, run);
      console.log(
        'PASS actual Restart Manager: maintenance/dialog veto, hidden idle exit, exact installation and no forced termination',
      );

      // The existing signed payload is kept byte-for-byte; this also exercises old
      // managers when run before building the new customer version.
      if (process.env.METAEXAM_TEST_PACKAGED === '1') {
        const packagedExe = managerRuntimeFixture(root);
        desktop = await launchElectron({
          executablePath: packagedExe,
          args: ['--user-data-dir=' + path.join(root, 'packaged-profile')],
          env: { ...process.env, METAEXAM_CONFIG: config, METAEXAM_DESKTOP_SMOKE: '' },
        });
        const packagedPage = await desktop.firstWindow();
        await packagedPage.evaluate(() => window.metaexam.manager.connections());
        await packagedPage.getByRole('button', { name: '后台运行', exact: true }).click();
        const exited = desktop.waitForEvent('close');
        await closeInstalledManager(path.dirname(path.dirname(packagedExe)), run);
        await exited;
        desktop = undefined;
        assert.equal(sentinel.exitCode, null);
        console.log('PASS unchanged packaged manager exits gracefully while hidden');
      }
    } finally {
      await desktop
        ?.evaluate(() => {
          globalThis.releaseOperation?.();
          globalThis.releaseDialog?.();
          globalThis.maintenanceChild?.kill();
        })
        .catch(() => {});
      await desktop?.close();
      sentinel.kill();
      assert.equal(path.dirname(root), realpathSync.native(tmpdir()));
      assert.ok(path.basename(root).startsWith('MetaExam-manager-exit-'));
      await rm(root, { recursive: true, force: true });
    }
  });
});
