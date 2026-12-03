import { serverPort } from '../support/ports.mts';
import { launchBrowser } from '../support/browsers.mts';
import { withResources } from '../support/playwright.mts';
import { test } from '../support/playwright.mts';
import assert from 'node:assert/strict';
import { type Page } from 'playwright';
import { mkdirSync } from 'node:fs';
import { examFixture } from '../support/exams-fixture.mts';

test('lifecycle-ui：完整业务流程与失败保护', async () => {
  return withResources(async () => {
    const t = await examFixture();
    const browser = await launchBrowser({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const base = 'http://127.0.0.1:' + serverPort(t.app.getHttpServer());
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    mkdirSync('artifacts/lifecycle', { recursive: true });
    async function confirm(page: Page, label: string) {
      const action = page.getByRole('button', {
        name: new RegExp('^' + label.split('').join('\\s*') + '$'),
      });
      const dialog = page.getByRole('dialog').filter({ has: action });
      await dialog.waitFor();
      await dialog.locator(action).click();
      await dialog.waitFor({ state: 'hidden' });
    }
    try {
      const draft = await t.create('/papers', { name: '可删除的试卷', courseId: t.courseId });
      const exam = await t.create('/exams', { ...t.input, name: '可删除的考试' });
      await page.goto(base + '/login');
      await page.getByLabel('用户名', { exact: true }).fill('admin');
      await page.getByLabel('密码', { exact: true }).fill(t.password);
      await page.getByRole('button', { name: /登\s*录/ }).click();
      await page.getByRole('menuitem', { name: '个人信息' }).waitFor();
      await page.goto(base + '/papers');
      let row = page.getByRole('row').filter({ hasText: '可删除的试卷' });
      await row.getByRole('link', { name: /编\s*辑/ }).click();
      await page.getByLabel('试卷名称', { exact: true }).fill('可删除的试卷已编辑');
      await page.getByRole('button', { name: '保存草稿', exact: true }).click();
      await page.getByText('有未保存的修改', { exact: true }).waitFor({ state: 'hidden' });
      await page.goto(base + '/papers');
      row = page.getByRole('row').filter({ hasText: '可删除的试卷已编辑' });
      await row.getByRole('button', { name: '删除草稿' }).click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /取\s*消/ })
        .waitFor();
      assert.equal(
        await page
          .getByRole('dialog')
          .getByRole('button', { name: /取\s*消/ })
          .evaluate((e) => document.activeElement === e),
        true,
      );
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /取\s*消/ })
        .click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      assert.equal(await row.count(), 1);
      await row.getByRole('button', { name: '删除草稿' }).click();
      await confirm(page, '删除草稿');
      await row.waitFor({ state: 'hidden' });
      assert.equal(
        (await t.request('/papers/' + draft, 'GET', undefined, t.people.admin!.cookie)).statusCode,
        404,
      );
      row = page.getByRole('row').filter({ hasText: '数学冻结试卷' });
      await row.getByRole('button', { name: /归\s*档/ }).click();
      await confirm(page, '归档');
      await row.waitFor({ state: 'hidden' });
      await page.getByLabel('归档', { exact: true }).click();
      await page
        .locator('.ant-select-dropdown:visible')
        .getByText('已归档', { exact: true })
        .click();
      await page.getByRole('button', { name: /查\s*询/ }).click();
      await row.getByRole('button', { name: '取消归档', exact: true }).waitFor();
      await row.getByRole('button', { name: '取消归档', exact: true }).click();
      await confirm(page, '取消归档');
      await row.waitFor({ state: 'hidden' });
      await page.goto(base + '/exams');
      row = page.getByRole('row').filter({ hasText: '可删除的考试' });
      await row.getByRole('link', { name: /编\s*辑/ }).click();
      await page.getByRole('dialog').getByLabel('考试名称', { exact: true }).fill('考试已编辑');
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /保\s*存/ })
        .click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      await page.goto(base + '/exams');
      row = page.getByRole('row').filter({ hasText: '考试已编辑' });
      await row.getByRole('button', { name: '删除草稿' }).click();
      await confirm(page, '删除草稿');
      await row.waitFor({ state: 'hidden' });
      assert.equal(
        (await t.request('/exams/' + exam, 'GET', undefined, t.people.admin!.cookie)).statusCode,
        404,
      );
      await page.goto(base + '/question-banks/' + t.bank);
      row = page.getByRole('row').filter({ hasText: '仅教师可见的考题' });
      await row.getByRole('checkbox').check();
      await page.getByRole('button', { name: '批量删除', exact: true }).click();
      await confirm(page, '批量删除');
      await row.waitFor({ state: 'hidden' });
      await page.getByLabel('回收站', { exact: true }).click();
      await page
        .locator('.ant-select-dropdown:visible')
        .getByText('回收站', { exact: true })
        .click();
      await page.getByRole('button', { name: /查\s*询/ }).click();
      await row.getByRole('button', { name: '恢复题目' }).waitFor();
      assert.equal(await row.getByRole('button', { name: /编\s*辑/ }).count(), 0);
      await page.screenshot({ path: 'artifacts/lifecycle/trash-desktop.png', fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: 'artifacts/lifecycle/trash-mobile.png', fullPage: true });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await row.getByRole('button', { name: '恢复题目' }).click();
      await confirm(page, '恢复题目');
      await row.waitFor({ state: 'hidden' });
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(base + '/question-banks');
      row = page.getByRole('row').filter({ hasText: '考试题库' });
      await row.getByRole('button', { name: /归\s*档/, exact: true }).click();
      await confirm(page, '归档');
      await row.getByRole('cell', { name: '已归档', exact: true }).waitFor();
      assert.equal(await row.getByRole('button', { name: '编辑题库' }).count(), 0);
      await row.getByRole('button', { name: '取消归档' }).click();
      await confirm(page, '取消归档');
      await row.getByRole('button', { name: '编辑题库' }).waitFor();
      await row.getByRole('button', { name: '删除题库' }).click();
      await confirm(page, '删除题库');
      await row.waitFor({ state: 'hidden' });
      await page.goto(base + '/question-banks?deleted=true');
      await row.getByRole('button', { name: '恢复题库' }).click();
      await confirm(page, '恢复题库');
      await row.waitFor({ state: 'hidden' });
      await page.goto(base + '/courses');
      row = page.getByRole('row').filter({ hasText: '数学' });
      await row.getByRole('button', { name: /删\s*除/ }).click();
      await confirm(page, '删除');
      await page
        .getByRole('dialog')
        .getByText(/存在授课安排/)
        .waitFor();
      await page.getByRole('dialog').getByRole('button').click();
      await page.goto(base + '/assignments');
      row = page.getByRole('row').filter({ hasText: 'teacher' }).filter({ hasText: '数学' });
      await row.getByRole('button', { name: /编\s*辑/ }).click();
      await page.getByRole('dialog').getByLabel('课程', { exact: true }).click();
      await page
        .locator('.ant-select-dropdown:visible .ant-select-item-option')
        .filter({ hasText: '科学' })
        .click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /保\s*存/ })
        .click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      await page
        .getByRole('row')
        .filter({ hasText: 'teacher' })
        .filter({ hasText: '科学' })
        .waitFor();
      assert.deepEqual(errors, []);
      console.log(
        'PASS real browser edit links, cancel default, draft deletion, archive, batch recycle/restore, reference refusal, assignment editing and narrow layout',
      );
    } catch (e) {
      await page.screenshot({ path: 'artifacts/lifecycle/failure.png', fullPage: true });
      console.error((await page.locator('body').innerText()).slice(-2500));
      throw e;
    } finally {
      await browser.close();
      await t.close();
    }
  });
});
