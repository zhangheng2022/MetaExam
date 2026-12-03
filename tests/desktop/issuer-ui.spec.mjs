import { execFileSync } from 'node:child_process';
import { launchElectron } from '../support/browsers.mts';
import { test, withResources } from '../support/playwright.mts';
import { mkdtempSync } from '../support/directories.mts';
import { mkdirSync, copyFileSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { assertProductBrand } from '../support/brand.mts';
import { prepareKey } from '../../provider/prepare-key.mjs';
import { machineCode, verifyActivation } from '../../packages/domain/dist/index.js';
import { verifyExecutable } from '../../installer/signing/signing.mjs';
test('便携签发器缺密钥反馈、签发、复制与重新签发', () =>
  withResources(async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'MetaExam-permanent-'));
    const profile = path.join(home, 'profile');
    mkdirSync(profile);
    const packaged = process.env.METAEXAM_TEST_PACKAGED === '1';
    // Windows short paths can contain a tilde even when the original folder name has none.
    const runDir = packaged ? path.join(home, 'portable~QA') : profile;
    if (packaged) {
      mkdirSync(runDir);
      const version = JSON.parse(readFileSync('apps/issuer/package.json', 'utf8')).version;
      const zip = path.resolve('artifacts/MetaExam-Issuer-' + version + '-win-x64.zip');
      const entries = execFileSync('tar.exe', ['-tf', zip], { encoding: 'utf8' })
        .trimEnd()
        .split(/\r?\n/);
      assert.ok(
        entries.includes('MetaExam.Issuer.exe'),
        'Explorer must see the EXE at the ZIP root',
      );
      assert.ok(
        entries.every((entry) => !entry.startsWith('./')),
        'Unexpected ZIP dot directory',
      );
      execFileSync('tar.exe', ['-xf', zip, '-C', runDir]);
      verifyExecutable(path.join(runDir, 'MetaExam.Issuer.exe'));
    }
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await launchElectron({
      executablePath: packaged
        ? path.join(runDir, 'MetaExam.Issuer.exe')
        : path.resolve('apps/desktop/node_modules/electron/dist/electron.exe'),
      args: [...(packaged ? [] : ['apps/issuer']), '--user-data-dir=' + profile],
      env,
    });
    const page = await app.firstWindow();
    await assertProductBrand(page);
    const machine = machineCode('machine-guid', ['test-device']);
    assert.equal(await page.getByRole('button', { name: '生成激活码' }).isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: '复制激活码' }).count(), 0);
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
    await page.getByLabel('服务器机器码').fill(machine);
    const generate = page.getByRole('button', { name: '生成激活码' });
    await generate.click();
    await page.getByText(/请将配套的 signing-key/).waitFor();
    const keys = path.join(home, 'keys');
    prepareKey(keys, '0.0.1');
    copyFileSync(path.join(keys, 'signing-key.json'), path.join(runDir, 'signing-key.json'));
    await generate.click();
    const output = page.getByLabel('永久激活码');
    await output.waitFor();
    const code = await output.inputValue();
    const [key] = JSON.parse(readFileSync(path.join(keys, 'production-trust.json'))).keys;
    assert.equal(verifyActivation(code, new Map([[key.kid, key.publicKey]]), machine), code);
    // Capture the native clipboard call without replacing the developer's system clipboard.
    await app.evaluate(({ clipboard }) => {
      clipboard.writeText = (text) => {
        globalThis.copiedActivation = text;
      };
    });
    await page.getByRole('button', { name: '复制激活码' }).click();
    await page.getByRole('button', { name: '已复制' }).waitFor();
    assert.equal(await app.evaluate(() => globalThis.copiedActivation), code);
    await page.getByLabel('服务器机器码').fill(machine + '\n');
    assert.equal(await output.count(), 0);
    await generate.click();
    await output.waitFor();
    assert.equal(await output.inputValue(), code);
    await page.getByLabel('服务器机器码').fill('incorrect');
    await generate.click();
    await page.getByText('机器码不完整或校验失败，请重新复制。').waitFor();
    assert.equal(await output.count(), 0);
    assert.equal(existsSync(path.join(profile, 'issuer.sqlite')), false);
    await app.close();
    if (packaged) console.log('PASS packaged issuer real Electron');
  }));
