import { serverPort } from '../support/ports.mts';
import { launchBrowser } from '../support/browsers.mts';
import { withResources } from '../support/playwright.mts';
import { test } from '../support/playwright.mts';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { type Route } from 'playwright';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { mkdtempSync } from '../support/directories.mts';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { gradeNextAttempt, BackupService, createDatabase } from '../../packages/db/dist/index.js';
import { attemptFixture } from '../support/attempts-fixture.mts';

test('experience-acceptance：完整业务流程与失败保护', async () => {
  return withResources(async () => {
    const t = await attemptFixture();
    const destination = mkdtempSync(path.join(tmpdir(), 'MetaExam-acceptance-'));
    let browser;
    try {
      const teacher = t.people.teacher!.cookie;
      const images = [{ id: t.imageId, alt: '原始图片' }];
      const sharp = createRequire(path.resolve('packages/db/package.json'))('sharp');
      for (const color of ['#1677ff', '#ff0000']) {
        const bytes = await sharp({
          create: { width: 640, height: 480, channels: 3, background: color },
        })
          .png()
          .toBuffer();
        const form = new FormData();
        form.append('file', new Blob([bytes], { type: 'image/png' }), 'image.png');
        const response = await fetch(
          'http://127.0.0.1:' +
            serverPort(t.app.getHttpServer()) +
            `/api/v1/question-banks/${t.bank}/attachments`,
          { method: 'POST', headers: { cookie: t.people.admin!.cookie }, body: form },
        );
        assert.equal(response.status, 201);
        images.push({ id: (await response.json()).id, alt: '多图片 ' + color });
      }
      async function checked(url: string, method = 'GET', body?: object, cookie = teacher) {
        const response = await t.request(url, method, body, cookie);
        assert.ok(response.statusCode < 300, response.body);
        return response.statusCode === 204 ? undefined : response.json();
      }
      async function clock(id: string, finish = false) {
        const c = await t.db.pool.connect();
        try {
          await c.query('BEGIN');
          await c.query('ALTER TABLE exams DISABLE TRIGGER exams_guard');
          await c.query(
            finish
              ? "UPDATE exams SET starts_at=clock_timestamp()-interval '3 hours',ends_at=clock_timestamp()-interval '1 second' WHERE id=$1"
              : "UPDATE exams SET starts_at=clock_timestamp()-interval '1 minute',ends_at=clock_timestamp()+interval '2 hours' WHERE id=$1",
            [id],
          );
          await c.query('ALTER TABLE exams ENABLE TRIGGER exams_guard');
          await c.query('COMMIT');
        } catch (e) {
          await c.query('ROLLBACK');
          throw e;
        } finally {
          c.release();
        }
      }
      async function questions(start: number, count: number, type: 'boolean' | 'essay') {
        for (let i = start; i < start + count; i++)
          await t.create(`/question-banks/${t.bank}/questions`, {
            stem: i === 40 ? '长题干阅读与自动换行。'.repeat(500) : `整体验收 ${type} ${i}`,
            images: i === 40 ? images : [],
            content:
              type === 'boolean' ? { type, answer: true } : { type, referenceAnswer: '人工参考' },
            difficulty: 2,
            tags: [],
            knowledgePoints: [],
            explanation: '参考解析',
          });
      }
      await questions(1, 39, 'boolean');
      await questions(1, 4, 'essay');
      async function paper(objective: number) {
        const p = await checked('/papers', 'POST', {
          name: `整体验收 ${objective} + 5`,
          courseId: t.courseId,
        });
        let revision = 1;
        for (let remaining = objective; remaining > 0; remaining -= 100)
          await checked(`/papers/${p.id}/draw`, 'POST', {
            revision: revision++,
            bankId: t.bank,
            type: 'boolean',
            count: Math.min(remaining, 100),
            score: 1,
          });
        await checked(`/papers/${p.id}/draw`, 'POST', {
          revision: revision++,
          bankId: t.bank,
          type: 'essay',
          count: 5,
          score: 1,
        });
        const frozen = await checked(`/papers/${p.id}/freeze`, 'POST', { revision });
        const exam = await checked('/exams', 'POST', {
          ...t.input,
          name: `整体验收 ${objective + 5} 题`,
          paperVersionId: frozen.id,
        });
        await checked(`/exams/${exam.id}/publish`, 'POST', { revision: 1 });
        await clock(exam.id);
        return exam.id as string;
      }
      const exam = await paper(40),
        attempts: string[] = [];
      for (const cookie of [t.people.student!.cookie, t.second.cookie]) {
        const a = await checked(`/my-exams/${exam}/start`, 'POST', {}, cookie);
        attempts.push(a.id);
        for (let position = 41; position <= 45; position++)
          await checked(
            `/attempts/${a.id}/questions/${position}`,
            'PUT',
            { revision: 0, mutationId: randomUUID(), answer: { type: 'essay', text: '答题验收' } },
            cookie,
          );
        await checked(
          `/attempts/${a.id}/questions/41/review-mark`,
          'PUT',
          { revision: 0, mutationId: randomUUID(), marked: true },
          cookie,
        );
        await checked(`/attempts/${a.id}/submit`, 'POST', { revision: 5 }, cookie);
      }
      while (await gradeNextAttempt(t.db)) {
        /* actual grading worker behavior */
      }
      const list = await checked(`/grading/exams/${exam}/candidates?pageSize=1&state=pending`);
      assert.equal(list.total, 2);
      assert.equal(list.items.length, 1);
      assert.equal(list.items[0].firstPendingPosition, 41);
      const next = await checked(
        `/grading/exams/${exam}/attempts/${list.items[0].attemptId}/next-pending`,
      );
      assert.notEqual(next.attemptId, list.items[0].attemptId);
      assert.equal(next.position, 41);
      browser = await launchBrowser({ channel: 'msedge', headless: true });
      const page = await browser.newPage({ viewport: { width: 1366, height: 900 } }),
        base = 'http://127.0.0.1:' + serverPort(t.app.getHttpServer());
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(base + '/login');
      await page.getByLabel('用户名', { exact: true }).fill('teacher');
      await page.getByLabel('密码', { exact: true }).fill(t.password);
      await page.getByRole('button', { name: /登\s*录/ }).click();
      await page.getByRole('button', { name: '退出登录' }).waitFor();
      await page.goto(base + `/exams/${exam}`);
      await page.getByText(/已交卷 2 人。最近成功读取/).waitFor();
      let releaseProgress!: (route: Route) => void;
      const heldProgress = new Promise<Route>((resolve) => {
        releaseProgress = resolve;
      });
      let progressRequests = 0;
      const progressPattern = '**/api/v1/exams/' + exam + '/progress';
      await page.route(progressPattern, async (route) => {
        progressRequests++;
        if (progressRequests === 1) releaseProgress(route);
        else await route.continue();
      });
      await page.getByRole('button', { name: '刷新状态', exact: true }).click();
      const held = await heldProgress;
      for (const hidden of [true, false])
        await page.evaluate((value) => {
          Object.defineProperty(document, 'hidden', { configurable: true, value });
          document.dispatchEvent(new Event('visibilitychange'));
        }, hidden);
      assert.equal(
        progressRequests,
        1,
        'Visibility recovery must not overlap an unfinished request',
      );
      const refreshedProgress = page.waitForResponse(
        (response) => response.url().endsWith('/progress') && response.status() === 200,
      );
      await held.fulfill({
        status: 503,
        contentType: 'application/json',
        body: '{"message":"过期响应不应出现"}',
      });
      await refreshedProgress;
      assert.equal(progressRequests, 2);
      await page.getByText(/已交卷 2 人。最近成功读取/).waitFor();
      assert.equal(await page.getByText('过期响应不应出现', { exact: true }).count(), 0);
      await page.unroute(progressPattern);
      await page.goto(base + `/exams/${exam}/grading?pageSize=1&state=pending`);
      await page.getByRole('button', { name: '查看答卷', exact: true }).click();
      const dialog = page.getByRole('dialog');
      for (let position = 41; position <= 45; position++) {
        await dialog.getByText(`第 ${position} 题`, { exact: false }).first().waitFor();
        await dialog.getByLabel('本题得分', { exact: true }).fill('1');
        await dialog.getByRole('button', { name: '保存并下一道待评', exact: true }).click();
      }
      await dialog
        .getByText('本份答卷没有其他待评题目，可继续下一位考生', { exact: true })
        .waitFor();
      const nextResponse = page.waitForResponse((response) =>
        response.url().includes('/next-pending'),
      );
      await dialog.getByRole('button', { name: '下一位待评考生', exact: true }).click();
      const nextBody = await (await nextResponse).json();
      assert.equal(nextBody.attemptId, next.attemptId);
      await dialog.getByText('第 41 题', { exact: false }).first().waitFor();
      for (let position = 41; position <= 45; position++)
        await checked(
          `/grading/exams/${exam}/attempts/${next.attemptId}/questions/${position}`,
          'PUT',
          { revision: 1, score: 1, comment: '' },
        );
      await clock(exam, true);
      const overview = await checked(`/grading/exams/${exam}`);
      assert.equal(overview.pendingCount, 0);
      await checked(`/grading/exams/${exam}/publish`, 'POST', { revision: overview.revision });
      const report = await checked(`/reports/exams/${exam}`);
      assert.equal(report.statistics.presentCount, 2);
      assert.equal(report.questions.length, 45);
      const exported = await t.request(
        `/reports/exams/${exam}/export`,
        'POST',
        { passPercent: 60, q: '', status: 'all', sort: 'username' },
        teacher,
      );
      assert.equal(exported.statusCode, 200);

      await questions(40, 155, 'boolean');
      const large = await paper(195);
      const entered = await checked(
        `/my-exams/${large}/start`,
        'POST',
        {},
        t.people.student!.cookie,
      );
      await page.context().clearCookies();
      await page.goto(base + '/login');
      await page.getByLabel('用户名', { exact: true }).fill('student');
      await page.getByLabel('密码', { exact: true }).fill(t.password);
      await page.getByRole('button', { name: /登\s*录/ }).click();
      await page.getByRole('button', { name: '退出登录' }).waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(base + '/attempts/' + entered.id);
      await page.getByText('你的答案', { exact: true }).waitFor();
      await page.getByRole('button', { name: '打开答题卡', exact: true }).click();
      assert.equal(
        await page.getByRole('navigation', { name: '题号导航' }).getByRole('button').count(),
        200,
      );
      await page.getByRole('button', { name: '第 200 题', exact: true }).click();
      await page.getByLabel('简答题答案', { exact: true }).waitFor();
      await page.getByRole('button', { name: /^交\s*卷$/ }).click();
      await page.getByRole('dialog').getByRole('button', { name: '继续检查' }).waitFor();
      assert.equal(
        await page.getByRole('dialog').locator('.attempt-submit-map button').count(),
        200,
      );
      const buttons = await page
        .getByRole('dialog')
        .getByRole('button', { name: '继续检查' })
        .boundingBox();
      assert.ok(buttons && buttons.y + buttons.height <= 844);
      await page.getByRole('dialog').getByRole('button', { name: '继续检查' }).click();
      const longPosition = (
        await t.db.pool.query(
          "SELECT i.position FROM exam_attempts a JOIN paper_version_items i ON i.paper_version_id=a.paper_version_id JOIN question_versions q ON q.id=i.question_version_id WHERE a.id=$1 AND length(q.content->>'stem')>2000",
          [entered.id],
        )
      ).rows[0].position;
      await page.getByRole('button', { name: '打开答题卡', exact: true }).click();
      await page.getByRole('button', { name: `第 ${longPosition} 题`, exact: true }).click();
      await page.getByAltText('原始图片', { exact: true }).waitFor();
      assert.equal(await page.locator('.attempt-work img').count(), 3);
      mkdirSync('artifacts/experience-acceptance', { recursive: true });
      for (const width of [390, 768, 1366]) {
        await page.setViewportSize({ width, height: 900 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.screenshot({
          path: `artifacts/experience-acceptance/attempt-${width}.png`,
          fullPage: true,
        });
      }
      await page.setViewportSize({ width: 768, height: 900 });
      await page.getByRole('button', { name: '打开答题卡', exact: true }).click();
      await page.getByRole('button', { name: '第 200 题', exact: true }).click();
      await page.getByLabel('简答题答案', { exact: true }).waitFor();
      await page.setViewportSize({ width: 1366, height: 900 });
      await page.evaluate(() => {
        document.documentElement.style.zoom = '2';
      });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.getByLabel('简答题答案', { exact: true }).fill('缩放下输入');
      await page.getByRole('button', { name: '保存答案', exact: true }).click();
      await page.getByText(/已保存 ·/).waitFor();
      assert.deepEqual(errors, []);
      const summary = await checked(
        `/attempts/${entered.id}`,
        'GET',
        undefined,
        t.people.student!.cookie,
      );
      await checked(
        `/attempts/${entered.id}/submit`,
        'POST',
        { revision: summary.revision },
        t.people.student!.cookie,
      );
      await clock(large, true);
      await browser.close();
      browser = undefined;
      await t.app.close();
      const scores = (
        await t.db.pool.query(
          'SELECT s.* FROM attempt_scores s JOIN exam_attempts a ON a.id=s.attempt_id WHERE a.exam_id=$1 ORDER BY s.attempt_id,s.position',
          [exam],
        )
      ).rows;
      await t.db.pool.end();
      const service = new BackupService(t.config, {
        key: randomBytes(32),
        bin: path.resolve('.tools/pgsql/bin'),
        runtimeRole: t.config.database.user,
        secureDirectory: async () => {},
      });
      const { BackupWorkflow } = createRequire(import.meta.url)(
        '../../apps/worker/dist/backup-workflow.js',
      ) as typeof import('../../apps/worker/src/backup-workflow');
      const workflow = new BackupWorkflow({
        home: t.config.home,
        inventory: async () => ({ api: false, worker: false }),
        preflight: (
          createRequire(import.meta.url)(
            '../../apps/worker/dist/backup-platform.js',
          ) as typeof import('../../apps/worker/src/backup-platform')
        ).backupPlatform(t.config, service).preflight,
        guard: (action) => service.guardWorkflow(action),
        change: async () => {},
        recover: () => service.recover(),
        progress: () => {},
        health: async () => {
          const db = createDatabase(t.config);
          try {
            await db.pool.query('SELECT 1');
          } finally {
            await db.pool.end();
          }
        },
      });
      const backup = await workflow.run({ operation: 'create', directory: destination }, () =>
        service.create(destination),
      );
      assert.ok(backup.fileCount >= 3, 'All question images are included');
      const changed = createDatabase(t.config);
      try {
        await changed.pool.query("UPDATE users SET display_name='备份后的变更' WHERE id=$1", [
          t.people.student!.id,
        ]);
      } finally {
        await changed.pool.end();
      }
      const folder = path.join(destination, 'MetaExam-' + backup.id + '.mbackup');
      await service.preview(folder);
      await workflow.run({ operation: 'restore', directory: folder, id: backup.id }, () =>
        service.restore(folder, backup.id),
      );
      const restored = createDatabase(t.config);
      try {
        assert.deepEqual(
          (
            await restored.pool.query(
              'SELECT s.* FROM attempt_scores s JOIN exam_attempts a ON a.id=s.attempt_id WHERE a.exam_id=$1 ORDER BY s.attempt_id,s.position',
              [exam],
            )
          ).rows,
          scores,
        );
        assert.ok(
          (
            await restored.pool.query('SELECT published_at FROM exam_grading WHERE exam_id=$1', [
              exam,
            ])
          ).rows[0].published_at,
        );
        assert.equal(
          (await restored.pool.query('SELECT count(*) FROM attempt_review_marks WHERE marked'))
            .rows[0].count,
          '2',
        );
        assert.notEqual(
          (
            await restored.pool.query('SELECT display_name FROM users WHERE id=$1', [
              t.people.student!.id,
            ])
          ).rows[0].display_name,
          '备份后的变更',
        );
      } finally {
        await restored.pool.end();
      }
      console.log(
        'PASS full create/publish/answer/mark/grade/publish/export/backup/restore chain; 40+5 continuous grading, cross-page candidate and 200-question narrow/CSS 200% layouts',
      );
    } finally {
      await browser?.close();
      const { Pool } = createRequire(path.resolve('packages/db/package.json'))('pg');
      const owner = new Pool({ ...t.config.database, database: 'postgres' });
      try {
        for (const name of readdirSync(t.config.home)) {
          const match = /^restore-([a-f0-9-]{36})$/.exec(name);
          if (!match) continue;
          const suffix = match[1]!.replaceAll('-', '');
          assert.match(suffix, /^[a-f0-9]{32}$/);
          for (const prefix of ['metaexam_old_', 'metaexam_restore_'])
            await owner.query('DROP DATABASE IF EXISTS ' + prefix + suffix + ' WITH (FORCE)');
        }
      } finally {
        await owner.end();
      }
      await t.close();
      if (
        path.dirname(destination) === path.resolve(tmpdir()) &&
        path.basename(destination).startsWith('MetaExam-acceptance-')
      )
        rmSync(destination, { recursive: true, force: true });
    }
  });
});
