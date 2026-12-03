import assert from 'node:assert/strict';
import { serverPort } from '../support/ports.mts';
import { launchElectron } from '../support/browsers.mts';
import { withResources } from '../support/playwright.mts';
import { test } from '../support/playwright.mts';

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

import { createTestApp as createApp } from '../support/app.mts';
import {
  BootstrapRepository,
  digestToken,
  activateMachine,
  machineForActivation,
} from '../../packages/db/dist/index.js';
import { licenseManagerFixture } from '../support/license-manager-fixture.mts';

test('license-manager-ui：完整业务流程与失败保护', async () => {
  return withResources(async () => {
    const t = await licenseManagerFixture(),
      output = path.resolve('artifacts/license-manager');
    mkdirSync(output, { recursive: true });
    let api, desktop;

    try {
      const token = randomBytes(32).toString('hex'),
        bootstrap = new BootstrapRepository(t.db);
      await bootstrap.issue(digestToken(token), new Date(Date.now() + 60000), {
        requestId: 'license-manager-ui',
      });
      await bootstrap.create(
        { username: 'license_admin', displayName: '测试管理员', password: 'unused' },
        token,
        'test-only-hash',
        { requestId: 'license-manager-ui' },
      );
      api = await createApp(t.config);
      await api.listen(0, '127.0.0.1');
      const port = serverPort(api.getHttpServer());
      const configFile = path.join(t.config.home, 'config.json');
      writeFileSync(configFile, JSON.stringify({ ...t.config, api: { ...t.config.api, port } }));
      desktop = await launchElectron({
        executablePath: path.resolve('apps/desktop/node_modules/electron/dist/electron.exe'),
        args: ['apps/desktop', '--user-data-dir=' + path.join(t.config.home, 'profile')],
        env: { ...process.env, METAEXAM_CONFIG: configFile, METAEXAM_DESKTOP_SMOKE: '' },
      });
      const page = await desktop.firstWindow();
      page.setDefaultTimeout(15000);
      await page.getByRole('button', { name: '授权维护', exact: true }).click();
      const activate = page.getByRole('button', { name: /^激\s*活$/ });
      const input = page.getByLabel('激活码', { exact: true });
      assert.equal(await activate.isDisabled(), true);
      assert.equal(await input.inputValue(), '');
      assert.equal(await page.getByText('未激活', { exact: true }).isVisible(), true);
      await page.getByRole('button', { name: '复制机器码' }).click();
      // The test process runs without elevation, so the real privileged bridge must refuse.
      await page.getByText('请以管理员身份启动管理器。', { exact: true }).waitFor();
      assert.equal(await input.isEnabled(), true);
      assert.equal(await activate.isDisabled(), true);
      const machine = await machineForActivation(t.db);
      const code = t.signPermanent(machine);
      await desktop.evaluate(async ({ ipcMain }, machine) => {
        ipcMain.removeHandler('license:machine');
        ipcMain.handle('license:machine', () => ({ status: 'success', value: machine }));
      }, machine);
      await page.getByRole('button', { name: '复制机器码' }).click();
      await page.getByText('机器码已复制').waitFor();
      // Exercise the actual server verifier using the isolated database; only elevation is simulated.
      await page.exposeFunction('fixtureActivate', async (raw) => {
        try {
          return { status: 'success', value: await activateMachine(t.db, raw) };
        } catch {
          return { status: 'error', code: 'BAD_FORMAT' };
        }
      });
      await desktop.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('license:activate');
        ipcMain.handle('license:activate', (event, raw) =>
          event.sender.executeJavaScript('window.fixtureActivate(' + JSON.stringify(raw) + ')'),
        );
      });
      await input.fill('invalid');
      assert.equal(await activate.isEnabled(), true);
      await activate.click();
      await page.getByText('激活码格式错误。').waitFor();
      assert.equal(await input.inputValue(), 'invalid');
      assert.equal(await page.getByText('未激活', { exact: true }).isVisible(), true);
      await input.fill(code);
      await page.getByRole('button', { name: /^激\s*活$/ }).click();
      await page.getByText('已永久激活', { exact: true }).first().waitFor();
      await page.waitForFunction(
        () => document.querySelector('textarea[aria-label="激活码"]')?.value === '',
      );
      assert.equal(await input.inputValue(), '');
      assert.equal(await activate.isDisabled(), true);
      await input.fill(code);
      await activate.click();
      await page.getByText('已永久激活', { exact: true }).first().waitFor();
      await input.fill('truncated');
      await activate.click();
      await page.getByText('激活码格式错误。').waitFor();
      assert.equal(await page.getByText('已永久激活', { exact: true }).isVisible(), true);
      assert.equal(await input.inputValue(), 'truncated');
      assert.equal(await page.getByRole('button', { name: '导入授权文件' }).count(), 0);
      assert.equal(await page.getByText(/续期/).count(), 0);
      await page.reload();
      await page.getByText('已永久激活', { exact: true }).waitFor();
      assert.equal(await page.getByText('未激活', { exact: true }).count(), 0);
    } catch (error) {
      if (desktop)
        await (
          await desktop.firstWindow()
        ).screenshot({ path: path.join(output, 'failure.png'), fullPage: true });
      throw error;
    } finally {
      await desktop?.close();
      await api?.close();
      await t.close();
    }
  });
});
