import { launchBrowser } from '../support/browsers.mts';
import { expect } from '@playwright/test';
import { test, withResources } from '../support/playwright.mts';
import { assertProductBrand } from '../support/brand.mts';
import { observePageEntries } from '../support/page-motion.mts';
import { availablePort } from '../support/ports.mts';
import { isolatedDatabase } from '../support/database-fixture.mts';
import { migrate, BootstrapRepository, digestToken } from '../../packages/db/dist/index.js';
import { randomBytes } from 'node:crypto';

import { spawn } from '../support/processes.mts';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

test('ui：完整业务流程与失败保护', async () => {
  return withResources(async () => {
    const root = path.resolve(import.meta.dirname, '../..'),
      port = await availablePort();
    const fixture = await isolatedDatabase();
    const { config, db } = fixture;
    await migrate(db);
    const conf = path.join(config.home, 'ui-config.json');
    writeFileSync(conf, JSON.stringify({ ...config, api: { ...config.api, port } }));
    const child = spawn(process.execPath, ['apps/api/dist/main.js'], {
      cwd: root,
      env: { ...process.env, METAEXAM_CONFIG: conf },
      stdio: 'ignore',
      windowsHide: true,
    });
    let browser;
    try {
      let ready = false;
      for (let i = 0; i < 60; i++) {
        try {
          if ((await fetch('http://127.0.0.1:' + port + '/health/ready')).ok) {
            ready = true;
            break;
          }
        } catch {
          /* boot */
        }
        await delay(250);
      }
      assert.ok(ready, 'API ready');
      browser = await launchBrowser({ channel: 'msedge', headless: true });
      const output = path.join(root, '.impeccable/review');
      mkdirSync(output, { recursive: true });
      const errors = [];
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      await page.addInitScript(() => {
        window.__cspViolations = [];
        document.addEventListener('securitypolicyviolation', (event) =>
          window.__cspViolations.push(event.violatedDirective),
        );
      });
      const externalRequests = [];
      page.on('request', (request) => {
        if (new URL(request.url()).origin !== 'http://127.0.0.1:' + port)
          externalRequests.push(request.url());
      });
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/api/v1/system/status', (route) => route.abort());
      await page.goto('http://127.0.0.1:' + port + '/status');
      await page.getByRole('alert').waitFor();
      await assertProductBrand(page);

      assert.equal(await page.getByText('无法获取', { exact: true }).count(), 3);
      assert.ok(await page.getByText('尚未获取检查结果', { exact: true }).isVisible());
      await page.screenshot({ path: path.join(output, 'initial-error.png'), fullPage: true });
      await page.unroute('**/api/v1/system/status');
      await page.goto('http://127.0.0.1:' + port + '/status');
      await page.getByText('本地数据库', { exact: true }).waitFor();
      await page.getByRole('button', { name: '重新检查' }).waitFor();
      await page.getByText('全部功能已开放', { exact: true }).waitFor();
      assert.equal(
        await page.getByText('请由本机维护人员导入有效授权文件。', { exact: true }).count(),
        0,
      );
      assert.ok(await page.getByRole('heading', { name: '运行概览', exact: true }).isVisible());
      await expect(page.locator('.ant-btn-primary')).toHaveCSS(
        'background-color',
        'rgb(22, 119, 255)',
      );
      assert.equal(await page.locator('.ant-card').count(), 1);
      const labelColors = await page
        .locator('.ant-descriptions-item-label')
        .first()
        .evaluate((element) => ({
          foreground: getComputedStyle(element).color,
          background: getComputedStyle(document.documentElement).backgroundColor,
        }));
      const luminance = (color) => {
        const channels = color
          .match(/[\d.]+/g)
          .slice(0, 3)
          .map(Number)
          .map((value) => value / 255)
          .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
        return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
      };
      const labelContrast =
        (luminance(labelColors.background) + 0.05) / (luminance(labelColors.foreground) + 0.05);
      assert.ok(labelContrast >= 4.5, 'license labels meet 4.5:1 contrast');
      await page.screenshot({ path: path.join(output, 'desktop.png'), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'no horizontal overflow',
      );
      await page.screenshot({ path: path.join(output, 'mobile.png'), fullPage: true });
      await page.route('**/api/v1/system/status', (route) => route.abort());
      await page.getByRole('button', { name: '重新检查' }).click();
      await page.getByRole('alert').waitFor();
      assert.ok(
        await page
          .getByRole('alert')
          .innerText()
          .then((t) => t.includes('上次检查结果')),
      );
      await page.screenshot({ path: path.join(output, 'error.png'), fullPage: true });
      await page.unroute('**/api/v1/system/status');
      await page.getByRole('button', { name: '重新检查' }).click();
      await page.getByRole('button', { name: '重新检查' }).waitFor();
      assert.equal(await page.getByRole('alert').count(), 0);
      assert.deepEqual(errors, []);
      assert.deepEqual(await page.evaluate(() => window.__cspViolations), []);
      assert.deepEqual(externalRequests, []);
      mkdirSync(path.join(root, 'artifacts'), { recursive: true });
      writeFileSync(
        path.join(root, 'artifacts/ui-results.json'),
        JSON.stringify(
          {
            timestamp: new Date().toISOString(),
            licenseLabelContrast: labelContrast,
            checks: [
              'initial failure is not shown as loading',
              'desktop status',
              'mobile 390px no overflow',
              'connection failure and stale data',
              'retry recovery',
              'no page JavaScript errors',
              'Ant Design components and theme render under CSP',
              'no external resource requests',
              'license label contrast at least 4.5:1',
            ],
          },
          null,
          2,
        ),
      );
      const setupToken = randomBytes(32).toString('hex');
      await new BootstrapRepository(db).issue(
        digestToken(setupToken),
        new Date(Date.now() + 60000),
        {
          requestId: 'ui-focus-test',
        },
      );
      const password = randomBytes(24).toString('hex');
      const setup = await fetch('http://127.0.0.1:' + port + '/api/v1/setup/administrator', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + setupToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'focus-admin',
          displayName: '焦点测试管理员',
          password,
        }),
      });
      assert.equal(setup.status, 201);
      await page.goto('http://127.0.0.1:' + port + '/login');
      await assertProductBrand(page);
      assert.match(await page.title(), /元考/);
      const favicon = await page.locator('link[rel="icon"]').getAttribute('href');
      assert.ok((await page.request.get('http://127.0.0.1:' + port + favicon)).ok());
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        const username = page.getByLabel('用户名', { exact: true });
        await username.click();
        const assertInputFocus = async (input) => {
          const readFocus = () =>
            input.evaluate((element) => {
              const frame = element.closest('.ant-input-affix-wrapper') ?? element;
              return {
                active: document.activeElement === element,
                outline: getComputedStyle(element).outlineStyle,
                border: getComputedStyle(frame).borderColor,
                shadow: getComputedStyle(frame).boxShadow,
              };
            });
          await expect.poll(readFocus).toEqual({
            active: true,
            outline: 'none',
            border: 'rgb(22, 119, 255)',
            shadow: expect.not.stringMatching(/^none$/),
          });
        };
        await assertInputFocus(username);
        await page.screenshot({
          path: path.join(output, `brand-login-${width}.png`),
          fullPage: true,
        });
        await page.keyboard.press('Tab');
        await assertInputFocus(page.getByLabel('密码', { exact: true }));
        await page.keyboard.press('Shift+Tab');
        await assertInputFocus(username);
      }
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      const entries = await observePageEntries(page);
      await page.getByLabel('用户名', { exact: true }).fill('focus-admin');
      await page.getByLabel('密码', { exact: true }).fill(password);
      await page.getByRole('button', { name: /登\s*录/ }).click();
      await page.getByRole('heading', { name: '工作台', exact: true }).waitFor();
      const navigation = page.getByRole('button', { name: '打开导航' });
      for (const reducedMotion of ['no-preference', 'reduce']) {
        await page.emulateMedia({ reducedMotion });
        await navigation.focus();
        await page.keyboard.press('Enter');
        await page.getByRole('dialog', { name: '元考导航' }).waitFor();
        await page.keyboard.press('Escape');
        await page.waitForFunction(
          () => document.activeElement?.getAttribute('aria-label') === '打开导航',
        );
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByRole('menuitem', { name: '账号管理' }).click();
      const filter = page.getByPlaceholder('输入用户名或姓名');
      await filter.fill('focus-admin');
      for (const reducedMotion of ['no-preference', 'reduce', 'no-preference']) {
        await page.emulateMedia({ reducedMotion });
        await expect
          .poll(() =>
            filter.evaluate((input) =>
              getComputedStyle(input)
                .transitionDuration.split(',')
                .some((duration) => parseFloat(duration) > 0),
            ),
          )
          .toBe(reducedMotion === 'no-preference');
        await expect(filter).toBeFocused();
        await expect(filter).toHaveValue('focus-admin');
      }
      await page.getByRole('button', { name: /查\s*询/ }).click();
      await page.waitForURL(/pageSize=/);
      await page.getByRole('menuitem', { name: '个人信息' }).click();
      await page.getByRole('heading', { name: '个人信息', exact: true }).waitFor();
      await page.goBack();
      await filter.waitFor();
      await page.goForward();
      await page.getByRole('heading', { name: '个人信息', exact: true }).waitFor();
      assert.deepEqual(await entries.jsonValue(), [
        'business-main:/workspace',
        'business-main:/',
        'business-main:/users',
        'business-main:/',
      ]);
      await page.getByRole('menuitem', { name: '班级管理' }).click();
      await page.getByRole('button', { name: '创建班级' }).click();
      await page.getByLabel('班级名称').fill('动效测试班');
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /保\s*存/ })
        .click();
      const roster = page.getByRole('link', { name: '学生名单' });
      const detail = await roster.getAttribute('href');
      await roster.click();
      await page.getByRole('link', { name: '返回班级列表' }).click();
      await roster.waitFor();
      assert.deepEqual((await entries.jsonValue()).slice(-3), [
        'business-main:/classes',
        'business-main:' + detail,
        'business-main:/classes',
      ]);
      await page.getByRole('menuitem', { name: '账号安全' }).click();
      await page.getByRole('menuitem', { name: '账号管理' }).click();
      await filter.fill('连续导航');
      await expect(filter).toHaveValue('连续导航');
      assert.deepEqual((await entries.jsonValue()).slice(-2), [
        'business-main:/change-password',
        'business-main:/users',
      ]);
      console.log('UI_CHECKS_PASSED');
    } finally {
      await browser?.close();
      if (child.pid && child.exitCode === null)
        execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      await fixture.close();
    }
  });
});
