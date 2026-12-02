import { observePageEntries } from '../support/page-motion.mts';
import { serverPort } from '../support/ports.mts';
import { launchBrowser } from '../support/browsers.mts';
import { withResources } from '../support/playwright.mts';
import { test } from '../support/playwright.mts';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

import { attemptFixture } from '../support/attempts-fixture.mts';

test('attempts-ui：完整业务流程与失败保护', async () => {
  return withResources(async () => {
    const t = await attemptFixture();
    let browser;
    mkdirSync('artifacts/m2-attempts', { recursive: true });
    try {
      await t.open();
      const base = 'http://metaexam-http.test:' + serverPort(t.app.getHttpServer());
      browser = await launchBrowser({
        channel: 'msedge',
        headless: true,
        args: ['--host-resolver-rules=MAP metaexam-http.test 127.0.0.1', '--no-proxy-server'],
      });
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      const errors: string[] = [],
        external: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('request', (r) => {
        if (new URL(r.url()).origin !== base) external.push(r.url());
      });
      try {
        await page.goto(base + '/login');
        assert.equal(await page.evaluate(() => window.isSecureContext), false);
        assert.equal(await page.evaluate(() => typeof crypto.randomUUID), 'undefined');
        await page.getByLabel('用户名', { exact: true }).fill('student');
        await page.getByLabel('密码', { exact: true }).fill(t.password);
        await page.getByRole('button', { name: /登\s*录/ }).click();
        await page.getByRole('menuitem', { name: '我的考试' }).click();
        await page.getByRole('button', { name: '进入考试', exact: true }).click();
        const summaryUrl = /\/api\/v1\/attempts\/[^/?]+$/;
        let summaryReads = 0;
        await page.route(summaryUrl, async (route) => {
          summaryReads++;
          await new Promise((resolve) => setTimeout(resolve, 11000));
          await route.continue();
        });
        await page
          .getByRole('dialog')
          .getByRole('button', { name: '进入考试', exact: true })
          .click();
        await page.getByText('你的答案', { exact: true }).waitFor({ timeout: 19000 });
        assert.equal(summaryReads, 1, 'a pending summary survives the next polling interval');
        await page.unroute(summaryUrl);
        const instructions = page.getByRole('region', { name: '作答说明', exact: true });
        assert.ok((await instructions.innerText()).includes(t.instructions));
        assert.equal(await instructions.locator('b').count(), 0);
        const id = new URL(page.url()).pathname.split('/').at(-1)!;
        const failedQuestion = `${base}/api/v1/attempts/${id}/questions/1`;
        await page.route(failedQuestion, (route) => route.fulfill({ status: 503, json: {} }));
        await page.reload();
        await page.getByRole('button', { name: '重新读取', exact: true }).waitFor();
        await page.getByRole('button', { name: /^交\s*卷$/ }).click();
        await page.getByRole('dialog').getByRole('button', { name: '继续检查' }).click();
        await page.getByRole('button', { name: '下一题', exact: true }).click();
        await page.getByRole('radio', { name: '选项甲', exact: true }).waitFor();
        await page.unroute(failedQuestion);
        await page.getByRole('button', { name: '上一题', exact: true }).click();
        await page.getByRole('radio', { name: '正确', exact: true }).waitFor();
        const markUrl = `${base}/api/v1/attempts/${id}/questions/1/review-mark`;
        await page.route(markUrl, (route) => route.abort());
        await page.getByRole('button', { name: '标记待检查', exact: true }).click();
        await page.getByRole('button', { name: '重试标记', exact: true }).waitFor();
        assert.equal(
          await page.getByRole('button', { name: '取消待检查', exact: true }).count(),
          0,
        );
        await page.unroute(markUrl);
        await page.getByRole('button', { name: '重试标记', exact: true }).click();
        await page.getByRole('button', { name: '取消待检查', exact: true }).waitFor();
        await page.reload();
        await page.getByRole('button', { name: '取消待检查', exact: true }).waitFor();
        assert.equal(
          await page.getByRole('button', { name: '第 1 题，待检查', exact: true }).count(),
          1,
        );
        await page.getByRole('button', { name: '取消待检查', exact: true }).click();
        await page.getByRole('button', { name: '标记待检查', exact: true }).waitFor();
        const firstAnswer = `${base}/api/v1/attempts/${id}/questions/1`;
        const written: { mutationId: string; answer: unknown }[] = [];
        await page.route(firstAnswer, async (route) => {
          if (route.request().method() !== 'PUT') return route.continue();
          written.push(route.request().postDataJSON());
          if (written.length !== 1) return route.continue();
          const response = await t.request(
            '/attempts/' + id + '/questions/1',
            'PUT',
            route.request().postDataJSON(),
            (await route.request().allHeaders()).cookie,
          );
          assert.equal(response.statusCode, 200, response.body);
          await route.abort();
        });
        await page.getByRole('radio', { name: '错误', exact: true }).check();
        await page.getByText('服务连接失败，请检查后台服务后重试。', { exact: true }).waitFor();
        await page.getByRole('button', { name: '清空本题', exact: true }).click();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: '确认清空', exact: true })
          .click();
        await page.getByText(/已保存 ·/).waitFor();
        assert.equal(written.length, 3);
        assert.deepEqual(written[0], written[1]);
        assert.notEqual(written[2]!.mutationId, written[0]!.mutationId);
        assert.equal(written[2]!.answer, null);
        assert.equal(
          await page.evaluate(async (url) => (await (await fetch(url)).json()).answer, firstAnswer),
          null,
        );
        await page.unroute(firstAnswer);
        await page.getByRole('radio', { name: '错误', exact: true }).check();
        await page.getByText(/已保存 ·/).waitFor();
        await page.getByRole('button', { name: '清空本题', exact: true }).click();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: '保留答案', exact: true })
          .click();
        assert.equal(
          await page.getByRole('radio', { name: '错误', exact: true }).isChecked(),
          true,
        );
        await page.getByRole('button', { name: '清空本题', exact: true }).click();
        const cleared = page.waitForResponse(
          (response) =>
            response.request().method() === 'PUT' && response.url().endsWith('/questions/1'),
        );
        await page
          .getByRole('dialog')
          .getByRole('button', { name: '确认清空', exact: true })
          .click();
        assert.equal((await cleared).status(), 200);
        await page.getByText(/已保存 ·/).waitFor();
        assert.equal(
          await page.getByRole('radio', { name: '错误', exact: true }).isChecked(),
          false,
        );
        assert.equal(
          await page.getByRole('button', { name: '清空本题', exact: true }).isDisabled(),
          true,
        );
        await page.getByRole('radio', { name: '错误', exact: true }).check();
        await page.getByText(/已保存 ·/).waitFor();
        await page.reload();
        await page.getByRole('radio', { name: '错误', exact: true }).waitFor();
        assert.equal(
          await page.getByRole('radio', { name: '错误', exact: true }).isChecked(),
          true,
        );
        assert.ok((await instructions.innerText()).includes(t.instructions));
        await page.getByRole('button', { name: '下一题', exact: true }).click();
        await page.getByRole('radio', { name: '选项甲', exact: true }).check();
        const pageEntries = await observePageEntries(page);
        await page.getByText(/已保存 ·/).waitFor();
        await page.getByRole('button', { name: '下一题', exact: true }).click();
        await page.getByRole('checkbox', { name: '选项甲', exact: true }).check();
        await page.getByRole('checkbox', { name: '选项乙', exact: true }).check();
        await page.getByText(/已保存 ·/).waitFor();
        await page.getByRole('button', { name: '下一题', exact: true }).click();
        await page.getByLabel('第 1 空', { exact: true }).fill('我的填空');
        await page.getByText(/已保存 ·/).waitFor();
        await page.getByRole('button', { name: '下一题', exact: true }).click();
        await page.getByLabel('简答题答案', { exact: true }).waitFor();
        assert.deepEqual(
          await pageEntries.jsonValue(),
          [],
          'saving and changing questions stay immediate',
        );
        await page.getByRole('img', { name: '作答示意图' }).waitFor();
        assert.ok(
          await page
            .getByRole('img', { name: '作答示意图' })
            .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
        );
        const saveUrl = base + '/api/v1/attempts/' + id + '/questions/5';
        await page.route(saveUrl, async (route) =>
          route.request().method() === 'PUT' ? route.abort() : route.continue(),
        );
        await page.getByLabel('简答题答案', { exact: true }).fill('断网时保留的输入');
        await page.getByText('服务连接失败，请检查后台服务后重试。', { exact: true }).waitFor();
        assert.equal(
          await page.getByLabel('简答题答案', { exact: true }).inputValue(),
          '断网时保留的输入',
        );
        const answerUrl = page.url();
        const logoutRequests: string[] = [];
        page.on('request', (request) => {
          if (request.url().endsWith('/auth/logout')) logoutRequests.push(request.method());
        });
        await page.getByRole('button', { name: '退出登录', exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: '继续编辑' }).click();
        assert.deepEqual(logoutRequests, []);
        assert.equal(
          await page.getByLabel('简答题答案', { exact: true }).inputValue(),
          '断网时保留的输入',
        );
        await page.getByRole('link', { name: '返回我的考试', exact: true }).click();
        await page.getByRole('dialog').getByText('放弃尚未保存的修改？', { exact: true }).waitFor();
        assert.equal(page.url(), answerUrl);
        await page
          .getByRole('dialog')
          .getByRole('button', { name: '继续编辑', exact: true })
          .click();
        assert.equal(
          await page.getByLabel('简答题答案', { exact: true }).inputValue(),
          '断网时保留的输入',
        );
        await page.getByRole('button', { name: '退出登录', exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: '放弃修改' }).click();
        await page.waitForURL('**/login');
        assert.deepEqual(logoutRequests, ['POST']);
        await page.getByLabel('用户名', { exact: true }).fill('student');
        await page.getByLabel('密码', { exact: true }).fill(t.password);
        await page.getByRole('button', { name: /登\s*录/ }).click();
        await page.getByRole('menuitem', { name: '我的考试' }).click();
        await page.getByRole('button', { name: '继续作答', exact: true }).click();
        await page.getByRole('button', { name: /第 5 题/ }).click();
        const essay = page.getByLabel('简答题答案', { exact: true });
        assert.notEqual(await essay.inputValue(), '断网时保留的输入');
        await essay.fill('断网时保留的输入');
        await page.getByRole('button', { name: '重试保存' }).waitFor();
        await page.goBack();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: '继续编辑', exact: true })
          .click();
        assert.equal(page.url(), answerUrl);
        await page.unroute(saveUrl);
        await page.getByRole('button', { name: '重试保存', exact: true }).click();
        await page.getByText(/已保存 ·/).waitFor();
        // Another browser revision wins. Current browser must not overwrite it.
        const latest = (
          await t.request(
            '/attempts/' + id + '/questions/5',
            'GET',
            undefined,
            t.people.student!.cookie,
          )
        ).json();
        await t.request(
          '/attempts/' + id + '/questions/5',
          'PUT',
          {
            revision: latest.revision,
            mutationId: randomUUID(),
            answer: { type: 'essay', text: '另一页面保存' },
          },
          t.people.student!.cookie,
        );
        await page.getByLabel('简答题答案', { exact: true }).fill('本页冲突输入');
        await page
          .getByText('答案已在其他页面更新，请重新读取后检查，不能覆盖旧版本', { exact: true })
          .waitFor();
        await page.getByRole('button', { name: '重新读取', exact: true }).click();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: '重新读取', exact: true })
          .click();
        await page.getByLabel('简答题答案', { exact: true }).waitFor();
        assert.equal(
          await page.getByLabel('简答题答案', { exact: true }).inputValue(),
          '另一页面保存',
        );
        assert.ok(!(await page.locator('body').innerText()).includes('秘密'));
        await page.screenshot({ path: 'artifacts/m2-attempts/answer-desktop.png', fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.getByRole('button', { name: '打开答题卡', exact: true }).waitFor();
        await page.evaluate(() => scrollTo(0, 0));
        const answerCard = await page.locator('.attempt-work > .ant-card').boundingBox();
        assert.ok(answerCard && answerCard.y < 600, '题目应在窄屏首屏内出现');
        await page.getByRole('button', { name: '打开答题卡', exact: true }).click();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: '第 5 题，已填写', exact: true })
          .click();
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        for (const width of [768, 1366, 683, 390]) {
          await page.setViewportSize({ width, height: 844 });
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
        await page.setViewportSize({ width: 390, height: 600 });
        await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        const statusBox = await page.getByLabel('作答状态', { exact: true }).boundingBox();
        assert.ok(statusBox && statusBox.y >= 0 && statusBox.y < 100, '滚动时状态条应保持可见');
        await page.setViewportSize({ width: 390, height: 844 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.screenshot({ path: 'artifacts/m2-attempts/answer-mobile.png', fullPage: true });
        await page.getByRole('button', { name: /^交\s*卷$/ }).click();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: '确认交卷', exact: true })
          .click();
        await page.getByText('交卷成功', { exact: true }).waitFor();
        assert.equal(await page.getByLabel('简答题答案').count(), 0);
        await page.reload();
        await page.getByText('交卷成功', { exact: true }).waitFor();
        await page.screenshot({ path: 'artifacts/m2-attempts/receipt-mobile.png', fullPage: true });
        assert.deepEqual(errors, []);
        assert.deepEqual(external, []);
        writeFileSync(
          'artifacts/m2-attempts/browser-results.json',
          JSON.stringify(
            {
              passed: true,
              checks: [
                'admission',
                'frozen instructions: plaintext + refresh',
                'five question types',
                'autosave+refresh',
                'safe image',
                'offline retry',
                'unsaved route/back navigation blocked; cancellation preserves input',
                'other-tab conflict',
                'mobile',
                'submit+receipt',
                'no external assets/answer leaks',
              ],
            },
            null,
            2,
          ),
        );
        console.log(
          'PASS browser admission/five types/autosave/refresh/offline retry/conflict/images/mobile/receipt',
        );
      } catch (e) {
        await page.screenshot({ path: 'artifacts/m2-attempts/failure.png', fullPage: true });
        writeFileSync('artifacts/m2-attempts/failure.txt', await page.locator('body').innerText());
        throw e;
      }
    } finally {
      await browser?.close();
      await t.close();
    }
  });
});
