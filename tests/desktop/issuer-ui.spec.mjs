import { launchElectron } from '../support/browsers.mts';
import { test, withResources } from '../support/playwright.mts';
import { assertProductBrand } from '../support/brand.mts';
import assert from 'node:assert/strict';
import { mkdtempSync } from '../support/directories.mts';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { verifyExecutable } from '../../installer/signing/signing.mjs';

test('issuer-ui：完整业务流程与失败保护', async () => {
  return withResources(async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'MetaExam-issuer-ui-'));
    const packaged = process.env.METAEXAM_TEST_PACKAGED === '1';
    const output = path.resolve(`artifacts/issuer-ui${packaged ? '-packaged' : ''}`);
    mkdirSync(output, { recursive: true });
    const password = 'UI test vault password 123456';
    const request = {
      schemaVersion: 1,
      product: 'MetaExam',
      requestId: randomUUID(),
      installationId: randomUUID(),
      deviceHash: 'b'.repeat(64),
      fingerprintVersion: 1,
      fingerprintMode: 'smbios',
      appVersion: '0.1.40',
    };
    writeFileSync(path.join(home, 'request.mreq'), JSON.stringify(request));
    let desktop;
    function cleanup() {
      if (
        path.dirname(home) !== path.resolve(tmpdir()) ||
        !path.basename(home).startsWith('MetaExam-issuer-ui-')
      )
        throw new Error('Unsafe cleanup');
      rmSync(home, { recursive: true, force: true });
    }
    try {
      if (packaged) {
        const version = JSON.parse(readFileSync('apps/issuer/package.json')).version;
        verifyExecutable(`artifacts/MetaExam-Issuer-Setup-${version}-win-x64.exe`);
        verifyExecutable('artifacts/issuer-payload/MetaExam.Issuer.exe');
      }
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      desktop = await launchElectron({
        executablePath: path.resolve(
          packaged
            ? 'artifacts/issuer-payload/MetaExam.Issuer.exe'
            : 'apps/desktop/node_modules/electron/dist/electron.exe',
        ),
        args: [
          ...(packaged ? [] : ['apps/issuer']),
          '--user-data-dir=' + path.join(home, 'profile'),
        ],
        env,
      });
      const page = await desktop.firstWindow();
      page.setDefaultTimeout(15000);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await desktop.evaluate(({ dialog }, home) => {
        globalThis.issuerTest = {
          open: home + '/request.mreq',
          save: home + '/license.mlic',
          cancel: false,
        };
        dialog.showOpenDialog = async () => ({
          canceled: globalThis.issuerTest.cancel,
          filePaths: [globalThis.issuerTest.open],
        });
        dialog.showSaveDialog = async () => ({
          canceled: globalThis.issuerTest.cancel,
          filePath: globalThis.issuerTest.save,
        });
      }, home);
      await page.getByLabel('口令', { exact: true }).fill(password);
      await assertProductBrand(page);

      await page.getByLabel('确认口令', { exact: true }).fill(password);
      await page.getByRole('button', { name: '创建密钥库', exact: true }).click();
      await page.getByRole('tab', { name: '签发授权', exact: true }).waitFor();
      assert.deepEqual(await page.getByRole('tab').allTextContents(), [
        '签发授权',
        '签发记录',
        '设置',
      ]);
      for (const reducedMotion of ['no-preference', 'reduce']) {
        await page.emulateMedia({ reducedMotion });
        for (const name of ['签发记录', '设置', '签发授权']) {
          await page.getByRole('tab', { name, exact: true }).click();
          const panel = page.getByRole('tabpanel', { name, exact: true });
          assert.equal(
            await panel.evaluate((el) => getComputedStyle(el).animationName),
            reducedMotion === 'reduce' ? 'none' : 'issuer-panel-enter',
          );
        }
      }
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      assert.equal(await page.getByLabel('签名密钥', { exact: true }).isVisible(), false);
      assert.equal(
        await page.getByRole('button', { name: '签发并保存', exact: true }).isDisabled(),
        true,
      );
      async function call(method, ...args) {
        const result = await page.evaluate(
          async ({ method, args }) => window.issuer[method](...args),
          {
            method,
            args,
          },
        );
        assert.equal(result.ok, true, JSON.stringify(result));
        return result.value;
      }
      await page.getByRole('button', { name: '导入客户申请', exact: true }).click();
      await page.getByLabel('客户名称', { exact: true }).fill('取消的新客户');
      await page.getByRole('button', { name: '取消导入', exact: true }).click();
      assert.equal((await call('snapshot')).customers.length, 0);
      await page.getByRole('button', { name: '导入客户申请', exact: true }).click();
      await page.getByLabel('客户名称', { exact: true }).fill('测试学校');
      await page.getByRole('button', { name: '使用此申请', exact: true }).click();
      await page.getByText('确认此实例此前从未签发', { exact: true }).waitFor();
      const imported = await call('snapshot');
      assert.equal(imported.customers.length, 1);
      assert.ok(imported.customers[0].id.startsWith('C-'));
      assert.equal(imported.instances[0].reconciled, false);
      // Reading again resolves the existing association without creating a customer.
      const summary = await call('readRequest');
      assert.equal(summary.customerId, imported.customers[0].id);
      assert.equal(summary.request.deviceHash, undefined);
      await call('cancelRequest');
      const stale = await page.evaluate(
        (id) => window.issuer.confirmRequest(id, { kind: 'new', name: '不得创建' }),
        summary.id,
      );
      assert.equal(stale.code, 'REQUEST_PREVIEW_EXPIRED');
      const frozenRequest = await call('readRequest');
      writeFileSync(
        path.join(home, 'request.mreq'),
        JSON.stringify({ ...request, deviceHash: 'c'.repeat(64) }),
      );
      await call('confirmRequest', frozenRequest.id, {
        kind: 'existing',
        customerId: imported.customers[0].id,
      });
      assert.equal(
        (await call('snapshot')).requests[0].deviceHash,
        request.deviceHash,
        'confirmation uses the captured file bytes',
      );
      writeFileSync(path.join(home, 'request.mreq'), JSON.stringify(request));
      const key = await call('createKey');
      assert.equal((await call('snapshot')).packages.length, 0);
      const pendingAtLock = await call('readRequest');
      await call('lock');
      await page.getByRole('button', { name: /^解\s*锁$/ }).waitFor();
      await page.getByLabel('口令', { exact: true }).fill('incorrect password 1234');
      await page.getByRole('button', { name: /^解\s*锁$/ }).click();
      await page.getByText('口令错误或密钥库损坏', { exact: true }).waitFor();
      await page.getByLabel('口令', { exact: true }).fill(password);
      await page.getByRole('button', { name: /^解\s*锁$/ }).click();
      await page.getByRole('tab', { name: '签发授权', exact: true }).click();
      const afterLock = await page.evaluate(
        ({ id, customerId }) => window.issuer.confirmRequest(id, { kind: 'existing', customerId }),
        { id: pendingAtLock.id, customerId: imported.customers[0].id },
      );
      assert.equal(afterLock.code, 'REQUEST_PREVIEW_EXPIRED');
      async function select(label, text) {
        await page.getByLabel(label, { exact: true }).click();
        await page.getByTitle(text, { exact: true }).last().click();
      }
      await select('客户申请', `测试学校 · 0.1.40 · ${request.installationId}`);
      await page.getByLabel('签名密钥', { exact: true }).waitFor({ state: 'hidden' });
      assert.equal(await page.getByLabel('签名密钥', { exact: true }).isVisible(), false);
      assert.equal(await page.getByLabel('签发环境', { exact: true }).count(), 0);
      assert.equal(await page.getByText('测试环境', { exact: true }).count(), 0);
      assert.equal(await page.getByText('正式环境', { exact: true }).count(), 0);
      await page.getByLabel('同时作答人数', { exact: true }).fill('30');
      await page.getByText('确认此实例此前从未签发', { exact: true }).click();
      await page
        .getByLabel('到期时间（北京时间，不含此时刻）', { exact: true })
        .fill('2030-12-31T23:59');
      await page.getByText('确认此实例此前从未签发', { exact: true }).click();
      await page.getByRole('button', { name: '签发并保存', exact: true }).click();
      await page.getByText('请确认首次签发，或在下方核对历史授权', { exact: true }).waitFor();
      assert.equal((await call('snapshot')).instances[0].reconciled, false);
      await page.getByText('确认此实例此前从未签发', { exact: true }).click();
      await page.screenshot({ path: path.join(output, 'signing.png'), fullPage: true });
      await desktop.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setSize(380, 720),
      );
      await page.waitForTimeout(300);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        true,
      );
      await page.screenshot({ path: path.join(output, 'signing-narrow.png'), fullPage: true });
      await desktop.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setSize(1120, 800),
      );
      await desktop.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.5),
      );
      await page.waitForTimeout(300);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        true,
      );
      await desktop.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1),
      );
      await page.getByText('签发永久授权，并确认无到期时间', { exact: true }).click();
      await page.getByRole('button', { name: '签发并保存', exact: true }).click();
      await page.getByText('本次签发为永久授权', { exact: true }).waitFor();
      await desktop.evaluate(({ dialog }) => {
        dialog.showSaveDialog = async () => ({ canceled: true });
      });
      await page.getByRole('button', { name: '确认签发', exact: true }).click();
      await page.getByText('已签发，尚未保存', { exact: true }).waitFor();
      const snapshot = await call('snapshot');
      assert.equal(snapshot.licenses.length, 1);
      assert.equal(snapshot.packages.length, 0);
      assert.equal(await page.getByText('客户包信任配置', { exact: true }).count(), 0);
      assert.equal(await page.getByLabel('客户包版本', { exact: true }).count(), 0);
      assert.equal(snapshot.licenses[0].kid, key.kid);
      assert.equal(snapshot.licenses[0].payload.minAppVersion, '0.0.0');
      assert.equal(snapshot.licenses[0].payload.maxAppMajor, Number.MAX_SAFE_INTEGER);
      await desktop.evaluate(({ dialog }, home) => {
        globalThis.issuerTest.save = home + '/license.mlic';
        dialog.showSaveDialog = async () => ({
          canceled: globalThis.issuerTest.cancel,
          filePath: globalThis.issuerTest.save,
        });
      }, home);
      await desktop.evaluate(() => {
        globalThis.issuerTest.cancel = true;
      });
      await page.getByRole('button', { name: '导出授权文件', exact: true }).click();
      assert.equal(existsSync(path.join(home, 'license.mlic')), false);
      await desktop.evaluate(() => {
        globalThis.issuerTest.cancel = false;
      });
      // Fail after real bytes have reached the file, before publication.
      await desktop.evaluate(() => {
        const files = process.getBuiltinModule('node:fs/promises');
        const open = files.open;
        files.open = async (...args) => {
          const handle = await open(...args);
          if (args[1] === 'wx') {
            files.open = open;
            handle.writeFile = async () => {
              await handle.write('partial');
              throw new Error('DISK_FULL');
            };
          }
          return handle;
        };
      });
      const failedExport = await page.evaluate(
        (id) => window.issuer.exportLicense(id),
        snapshot.licenses[0].id,
      );
      assert.equal(failedExport.ok, false);
      assert.equal(existsSync(path.join(home, 'license.mlic')), false);
      assert.equal(
        readdirSync(home).some((file) => file.startsWith('.metaexam-')),
        false,
      );
      // Removable FAT/exFAT media have no hard-link support.
      await desktop.evaluate(() => {
        const files = process.getBuiltinModule('node:fs/promises');
        const link = files.link;
        files.link = async () => {
          files.link = link;
          throw Object.assign(new Error('No hard links'), { code: 'ENOTSUP' });
        };
      });
      await page.getByRole('button', { name: '导出授权文件', exact: true }).click();
      await page.getByText('操作完成', { exact: true }).waitFor();
      assert.equal(
        JSON.parse(
          Buffer.from(
            JSON.parse(readFileSync(path.join(home, 'license.mlic'), 'utf8')).payload,
            'base64url',
          ),
        ).maxConcurrentAttempts,
        30,
      );
      await page.getByRole('button', { name: '导出授权文件', exact: true }).click();
      await page.getByText('文件已存在，请另选文件名', { exact: true }).waitFor();
      // Multiple enabled keys require an explicit choice without any package configuration.
      await call('createKey');
      await page.getByRole('button', { name: /^锁\s*定$/ }).click();
      await page.getByLabel('口令', { exact: true }).fill(password);
      await page.getByRole('button', { name: /^解\s*锁$/ }).click();
      await select('客户申请', `测试学校 · 0.1.40 · ${request.installationId}`);
      await page.getByLabel('签名密钥', { exact: true }).waitFor();
      assert.equal(await page.getByLabel('目标客户包信任清单', { exact: true }).count(), 0);
      assert.equal(await page.getByLabel('同时作答人数', { exact: true }).inputValue(), '');
      await select('签名密钥', key.kid);
      await page.getByLabel('同时作答人数', { exact: true }).fill('40');
      await page
        .getByLabel('到期时间（北京时间，不含此时刻）', { exact: true })
        .fill('2030-12-31T23:59');
      await page.getByRole('button', { name: '签发并保存', exact: true }).click();
      await page.getByRole('button', { name: '确认签发', exact: true }).waitFor();
      await page.getByRole('button', { name: /^取\s*消$/ }).click();
      assert.equal((await call('snapshot')).licenses.length, 1);
      await desktop.evaluate(({ dialog }) => {
        dialog.showSaveDialog = async () => ({
          canceled: globalThis.issuerTest.cancel,
          filePath: globalThis.issuerTest.save,
        });
      });
      const security = await desktop.evaluate(
        async ({ BrowserWindow }, preload) => {
          const current = BrowserWindow.getAllWindows()[0];
          const prefs = current.webContents.getLastWebPreferences();
          const other = new BrowserWindow({
            show: false,
            webPreferences: {
              preload,
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false,
            },
          });
          await other.loadURL(current.webContents.getURL());
          const result = await other.webContents.executeJavaScript('window.issuer.snapshot()');
          other.destroy();
          return {
            result,
            sandbox: prefs.sandbox,
            contextIsolation: prefs.contextIsolation,
            nodeIntegration: prefs.nodeIntegration,
          };
        },
        path.resolve(
          packaged
            ? 'artifacts/issuer-payload/resources/app.asar/dist/preload.js'
            : 'apps/issuer/dist/preload.js',
        ),
      );
      assert.deepEqual(security.result, { ok: false, code: 'IPC_DENIED' });
      assert.equal(security.sandbox, true);
      assert.equal(security.contextIsolation, true);
      assert.equal(security.nodeIntegration, false);
      await page.getByRole('tab', { name: '设置', exact: true }).click();
      await page.getByRole('button', { name: '签名密钥', exact: true }).click();
      await page.getByLabel('客户包版本').fill('0.1.53');
      await desktop.evaluate((_electron, home) => {
        globalThis.issuerTest.save = home + '/formal.json';
      }, home);
      await page
        .getByRole('row')
        .filter({ hasText: key.kid })
        .getByRole('button', { name: '导出正式公钥清单' })
        .click();
      await test.expect.poll(() => existsSync(path.join(home, 'formal.json'))).toBe(true);
      const exported = JSON.parse(readFileSync(path.join(home, 'formal.json'), 'utf8'));
      assert.equal(exported.environment, 'production');
      assert.equal(exported.version, '0.1.53');
      assert.equal(exported.keys[0].kid, key.kid);
      assert.deepEqual(Object.keys(exported.keys[0]).sort(), ['fingerprint', 'kid', 'publicKey']);
      await page.getByRole('button', { name: '备份与恢复', exact: true }).click();
      await desktop.evaluate((_electron, home) => {
        globalThis.issuerTest.save = home + '/backup.missuer';
      }, home);
      await page.getByLabel('导出备份口令', { exact: true }).fill(password);
      await page.getByRole('button', { name: '导出备份', exact: true }).click();
      await page.getByText('操作完成', { exact: true }).waitFor();
      assert.equal(existsSync(path.join(home, 'backup.missuer')), true);
      await desktop.evaluate((_electron, home) => {
        globalThis.issuerTest.open = home + '/backup.missuer';
      }, home);
      await page.getByLabel('选择并恢复口令', { exact: true }).fill(password);
      await page.getByRole('button', { name: '选择并恢复', exact: true }).click();
      await page.getByRole('button', { name: /^确\s*定$/ }).click();
      await page.getByText('恢复后待核对，暂不能签发', { exact: true }).waitFor();
      await call('setFloor', request.installationId, 1, '恢复后核对已签发文件', false);
      await page.getByLabel('核对说明', { exact: true }).fill('已确认全部签发记录及序号');
      await page.getByRole('button', { name: '确认已核对所有实例', exact: true }).click();
      await page.getByText('操作完成', { exact: true }).waitFor();
      await page.getByRole('tab', { name: '签发记录', exact: true }).click();
      await page.getByRole('button', { name: /^查\s*看$/ }).waitFor();
      await page.getByRole('button', { name: '续期／扩容', exact: true }).click();
      assert.equal(await page.getByLabel('同时作答人数', { exact: true }).inputValue(), '30');
      await select('签名密钥', key.kid);
      await page.getByLabel('同时作答人数', { exact: true }).fill('50');
      await page.getByRole('button', { name: '签发并保存', exact: true }).click();
      await page.getByText('30 → 50', { exact: true }).waitFor();
      await page.getByRole('button', { name: /^取\s*消$/ }).click();
      assert.equal((await call('snapshot')).licenses.length, 1);
      await desktop.evaluate((_electron, home) => {
        globalThis.issuerTest.save = home + '/renewal.mlic';
      }, home);
      await page.getByRole('button', { name: '签发并保存', exact: true }).click();
      await page.getByRole('button', { name: '确认签发', exact: true }).click();
      await page.getByText('授权已签发并保存', { exact: true }).waitFor();
      assert.equal(existsSync(path.join(home, 'renewal.mlic')), true);
      assert.equal((await call('snapshot')).licenses.length, 2);
      assert.equal((await call('snapshot')).instances[0].floor, 2);
      await page.getByRole('tab', { name: '签发记录', exact: true }).click();
      await page.screenshot({ path: path.join(output, 'records.png'), fullPage: true });
      await desktop.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setSize(380, 720),
      );
      await page.waitForTimeout(300);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        true,
      );
      await page.screenshot({ path: path.join(output, 'narrow.png'), fullPage: true });
      await page
        .getByRole('button', { name: /^查\s*看$/ })
        .first()
        .click();
      await page.getByRole('dialog', { name: '授权详情' }).waitFor();
      await desktop.evaluate(({ powerMonitor }) => powerMonitor.emit('lock-screen'));
      await page.getByRole('button', { name: /^解\s*锁$/ }).waitFor();
      assert.equal(await page.getByText('SHA-256', { exact: true }).count(), 0);
      const locked = await page.evaluate(() => window.issuer.snapshot());
      assert.equal(locked.code, 'LOCKED');
      await page.getByLabel('口令', { exact: true }).fill(password);
      await page.getByRole('button', { name: /^解\s*锁$/ }).click();
      await page.getByRole('tab', { name: '签发记录', exact: true }).waitFor();
      await desktop.evaluate(() => {
        globalThis.issuerOriginalNow = Date.now;
        globalThis.issuerOffset = 540000;
        Date.now = () => globalThis.issuerOriginalNow() + globalThis.issuerOffset;
      });
      await desktop.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0];
        window.focus();
        window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
        window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
      });
      await desktop.evaluate(() => {
        globalThis.issuerOffset = 630000;
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal((await page.evaluate(() => window.issuer.status())).value.unlocked, true);
      await desktop.evaluate(() => {
        globalThis.issuerOffset = 1200001;
      });
      await page.getByRole('button', { name: /^解\s*锁$/ }).waitFor();
      await desktop.evaluate(() => {
        Date.now = globalThis.issuerOriginalNow;
      });
      assert.equal((await page.evaluate(() => window.issuer.snapshot())).code, 'LOCKED');
      assert.deepEqual(errors, []);

      console.log(
        `PASS ${packaged ? 'packaged ' : ''}issuer real Electron unlock, form signing, backup/restore, native chooser adapters, cancellation, overwrite denial, IPC, lock-screen, idle locking and narrow layout`,
      );
    } catch (error) {
      if (desktop) {
        const page = await desktop.firstWindow();
        console.log(await page.locator('body').innerText());
        console.log(await page.evaluate(() => window.issuer.status()));
        await page
          .screenshot({ path: path.join(output, 'failure.png'), timeout: 3000 })
          .catch(() => {});
      }
      throw error;
    } finally {
      await desktop?.close();
      cleanup();
    }
  });
});
