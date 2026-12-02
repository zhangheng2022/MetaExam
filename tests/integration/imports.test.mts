import { serverPort } from '../support/ports.mts';
import { withResources } from '../support/vitest.mts';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { questionFixture } from '../support/questions-fixture.mts';
import { processOne, storedFile, AttachmentRepository } from '../../packages/db/dist/index.js';
import { makeTemplate, parseWorkbook } from '../../packages/db/dist/file-processor.js';
import { writeFile, readFile } from 'node:fs/promises';
import {
  officialWorkbook,
  workbook,
  workbookBytes,
  setCell,
  exampleRows,
  fixtureRow,
  verifyImportFormats,
} from '../support/import-formats.mts';

test('imports：预检、权限复核、重复确认与整批回滚流程', async () => {
  return withResources(async () => {
    const require = createRequire(path.resolve('packages/db/package.json')),
      XLSX = require('xlsx'),
      sharp = require('sharp');
    await verifyImportFormats();
    const t = await questionFixture();
    try {
      const { admin, teacher, other, student } = t.people;
      const base = 'http://127.0.0.1:' + serverPort(t.app.getHttpServer());
      const bank = await t.create('/question-banks', {
        name: '导入库',
        courseId: t.courseId,
        visibility: 'public',
      });
      const upload = async (
        bytes: Buffer,
        image = false,
        cookie = admin!.cookie,
        target = bank,
        extra = false,
        origin?: string,
      ) => {
        const form = new FormData();
        form.append(
          'file',
          new Blob([new Uint8Array(bytes)], {
            type: image
              ? 'image/png'
              : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          }),
          image ? 'test.png' : 'test.xlsx',
        );
        if (extra) form.append('file', new Blob(['extra']), 'extra.xlsx');
        return fetch(
          base + '/api/v1/question-banks/' + target + (image ? '/attachments' : '/imports'),
          { method: 'POST', headers: { cookie, ...(origin ? { origin } : {}) }, body: form },
        );
      };
      const bytes = await workbook(exampleRows);
      assert.equal((await parseWorkbook(bytes)).length, 5);
      for (const kind of ['merge', 'link']) {
        const b = officialWorkbook([exampleRows[0]!]);
        const sheet = b.Sheets['题库']!;
        if (kind === 'merge') sheet['!merges'] = [XLSX.utils.decode_range('A2:B2')];
        else setCell(sheet, 'A2', { text: '链接', hyperlink: 'https://example.com' });
        await assert.rejects(parseWorkbook(workbookBytes(b)), /INVALID_WORKBOOK/);
      }
      assert.equal(
        (await parseWorkbook(await workbook(Array.from({ length: 500 }, () => exampleRows[2]!))))
          .length,
        500,
      );
      await assert.rejects(
        parseWorkbook(await workbook(Array.from({ length: 501 }, () => exampleRows[2]!))),
        /INVALID_WORKBOOK/,
      );
      const template = await fetch(base + '/api/v1/question-banks/' + bank + '/import-template', {
        headers: { cookie: admin!.cookie },
      });
      assert.equal(template.status, 200);
      assert.equal(
        template.headers.get('content-disposition'),
        `attachment; filename*=UTF-8''${encodeURIComponent('元考题库导入模板.xlsx')}`,
      );
      assert.ok((await template.arrayBuffer()).byteLength > 1000);
      await assert.rejects(parseWorkbook(await makeTemplate()), /EMPTY_WORKBOOK/);
      assert.equal((await upload(bytes, false, student!.cookie)).status, 403);
      assert.equal((await upload(bytes, false, teacher!.cookie)).status, 403);
      assert.equal(
        (await upload(bytes, false, admin!.cookie, bank, false, 'https://evil.example')).status,
        403,
      );
      assert.equal((await upload(bytes, false, admin!.cookie, bank, true)).status, 400);
      assert.equal((await upload(Buffer.alloc(2 * 1024 * 1024 + 1))).status, 400);
      const start = await upload(bytes);
      assert.equal(start.status, 202, await start.clone().text());
      const id = (await start.json()).id;
      const report = async (batch: string) =>
        (
          await t.request(
            `/question-banks/${bank}/imports/${batch}`,
            'GET',
            undefined,
            admin!.cookie,
          )
        ).json();
      assert.equal((await report(id)).summary.status, 'pending');
      // A claim abandoned by another worker is recovered, with no duplicate report rows.
      await t.db.pool.query(
        "UPDATE jobs SET status='running',attempts=1,lease_token=$2,lease_until=now()-interval '1 second' WHERE payload->>'importId'=$1",
        [id, randomUUID()],
      );
      assert.equal(await processOne(t.db), true);
      let r = await report(id);
      assert.equal(r.summary.status, 'ready', JSON.stringify(r));
      assert.equal(r.summary.errors, 0);
      assert.equal(r.rows.total, 5);
      assert.equal(
        (await t.request(`/question-banks/${bank}/imports/${id}`, 'GET', undefined, other!.cookie))
          .statusCode,
        404,
      );
      const confirm = (batch: string, duplicatePolicy = 'skip') =>
        t.request(
          `/question-banks/${bank}/imports/${batch}/confirm`,
          'POST',
          { duplicatePolicy },
          admin!.cookie,
        );
      assert.deepEqual(
        (await Promise.all([confirm(id), confirm(id)])).map((x) => x.statusCode),
        [202, 202],
      );
      assert.equal((await confirm(id, 'keep')).statusCode, 409);
      await processOne(t.db);
      r = await report(id);
      assert.equal(r.summary.status, 'completed');
      assert.equal(r.summary.imported, 5);
      assert.equal((await confirm(id)).statusCode, 202);
      await t.db.pool.query(
        "UPDATE jobs SET status='running',attempts=1,lease_until=now()-interval '1 second' WHERE business_key=$1",
        ['question.apply:' + id],
      );
      await processOne(t.db);
      assert.equal(
        (await t.db.pool.query('SELECT count(*) FROM questions WHERE bank_id=$1', [bank])).rows[0]
          .count,
        '5',
      );
      // Numeric cells and their equivalent text must deduplicate after real persistence.
      const textRows = exampleRows.map((row) => ({
        ...row,
        values: row.values.map((value) => (typeof value === 'number' ? String(value) : value)),
      }));
      const second = await upload(await workbook([...textRows, textRows[0]!]));
      const id2 = (await second.json()).id;
      await processOne(t.db);
      assert.equal((await report(id2)).summary.duplicates, 6);
      await confirm(id2);
      await processOne(t.db);
      assert.equal((await report(id2)).summary.skipped, 6);
      const keep = await upload(await workbook([exampleRows[0]!]));
      const keepId = (await keep.json()).id;
      await processOne(t.db);
      await confirm(keepId, 'keep');
      await processOne(t.db);
      assert.equal((await report(keepId)).summary.imported, 1);
      const bad = await upload(
        await workbook([
          fixtureRow('单选题', '错误的答案', 'Z', [2, 3], 2),
          fixtureRow('判断题', { t: 'n', f: '1+1', v: 2 }, '正确'),
        ]),
      );
      const badId = (await bad.json()).id;
      await processOne(t.db);
      r = await report(badId);
      assert.equal(r.summary.errors, 2);
      assert.equal((await confirm(badId)).statusCode, 409);
      const fake = await upload(Buffer.from('not a workbook'));
      const fakeId = (await fake.json()).id;
      await processOne(t.db);
      assert.equal((await report(fakeId)).summary.status, 'failed');
      const png = await sharp({
        create: { width: 32, height: 20, channels: 3, background: '#1677ff' },
      })
        .png()
        .toBuffer();
      const image = await upload(png, true);
      assert.equal(image.status, 201, await image.clone().text());
      const imageId = (await image.json()).id;
      const imagePath = `/api/v1/question-banks/${bank}/attachments/${imageId}/content`;
      await assert.rejects(
        new AttachmentRepository(t.db).content(teacher!.id, bank, imageId),
        /NOT_FOUND/,
      );
      assert.equal(
        (await fetch(base + imagePath, { headers: { cookie: teacher!.cookie } })).status,
        404,
        'unreferenced upload is private',
      );
      assert.equal(
        (await fetch(base + imagePath, { headers: { cookie: student!.cookie } })).status,
        403,
      );
      assert.equal((await fetch(base + imagePath)).status, 401);
      assert.equal((await upload(Buffer.from('<svg onload="alert(1)"></svg>'), true)).status, 400);
      const q = {
        stem: '带图片的题目',
        content: { type: 'boolean', answer: true },
        difficulty: 2,
        tags: [],
        knowledgePoints: [],
        explanation: '',
        images: [{ id: imageId, alt: '蓝色示意图' }],
      };
      const create = await t.request(`/question-banks/${bank}/questions`, 'POST', q, admin!.cookie);
      assert.equal(create.statusCode, 201, create.body);
      const questionId = create.json().id;
      const getImage = await fetch(base + imagePath, { headers: { cookie: teacher!.cookie } });
      assert.equal(getImage.status, 200);
      assert.equal(getImage.headers.get('content-type'), 'image/png');
      assert.equal(getImage.headers.get('cache-control'), 'no-store');
      assert.equal(
        (await sharp(Buffer.from(await getImage.arrayBuffer())).metadata()).format,
        'png',
      );
      const outside = await t.create('/question-banks', {
        name: '另一题库',
        courseId: t.courseId,
        visibility: 'public',
      });
      assert.equal(
        (await t.request(`/question-banks/${outside}/questions`, 'POST', q, admin!.cookie))
          .statusCode,
        400,
      );
      assert.equal(
        (
          await t.request(
            `/question-banks/${bank}/questions/${questionId}`,
            'PATCH',
            { revision: 1, question: { ...q, images: [] } },
            admin!.cookie,
          )
        ).statusCode,
        200,
      );
      assert.equal(
        (await fetch(base + imagePath, { headers: { cookie: teacher!.cookie } })).status,
        200,
        'old version retains attachment',
      );
      await assert.rejects(
        t.db.pool.query('DELETE FROM question_version_attachments WHERE attachment_id=$1', [
          imageId,
        ]),
        /IMMUTABLE/,
      );
      const file = storedFile(t.db, 'images', imageId),
        original = await readFile(file);
      await writeFile(file, 'tamper');
      assert.equal(
        (await fetch(base + imagePath, { headers: { cookie: admin!.cookie } })).status,
        503,
      );
      await writeFile(file, original);
      const expired = await upload(bytes);
      const exp = (await expired.json()).id;
      await processOne(t.db);
      await t.db.pool.query(
        "UPDATE question_imports SET expires_at=now()-interval '1 second' WHERE id=$1",
        [exp],
      );
      assert.equal((await confirm(exp)).statusCode, 409);
      // Failure during the second insert rolls the complete import back; lease recovery retries once.
      const atomic = await upload(bytes);
      const atomicId = (await atomic.json()).id;
      await processOne(t.db);
      await confirm(atomicId, 'keep');
      const before = Number(
        (await t.db.pool.query('SELECT count(*) FROM questions')).rows[0].count,
      );
      await t.db.pool.query(
        `CREATE FUNCTION reject_test_question() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.content->>'stem'='零是偶数' THEN RAISE EXCEPTION 'TEST_FAILURE'; END IF; RETURN NEW; END; $$; CREATE TRIGGER reject_test BEFORE INSERT ON question_versions FOR EACH ROW EXECUTE FUNCTION reject_test_question()`,
      );
      await assert.rejects(processOne(t.db), /TEST_FAILURE/);
      assert.equal(
        Number((await t.db.pool.query('SELECT count(*) FROM questions')).rows[0].count),
        before,
      );
      await t.db.pool.query(
        'DROP TRIGGER reject_test ON question_versions; DROP FUNCTION reject_test_question()',
      );
      await processOne(t.db);
      assert.equal((await report(atomicId)).summary.imported, 5);
      assert.ok(
        !JSON.stringify(
          (
            await t.db.pool.query(
              "SELECT details FROM audit_events WHERE event LIKE 'question-import.%'",
            )
          ).rows,
        ).includes('一加一'),
      );
      const textBytes = await workbook(
        exampleRows
          .slice(0, 3)
          .map((r) => ({ ...r, values: ['混合：' + r.values[0], ...r.values.slice(1)] })),
      );
      assert.equal((await upload(textBytes, false, student!.cookie)).status, 403);
      assert.equal((await upload(textBytes, false, teacher!.cookie)).status, 403);
      for (const duplicate of [false, true]) {
        const response = await upload(textBytes);
        assert.equal(response.status, 202);
        const textId = (await response.json()).id;
        await processOne(t.db);
        const textReport = await report(textId);
        assert.equal(textReport.summary.status, 'ready');
        assert.equal(textReport.summary.errors, 0);
        assert.equal(textReport.summary.duplicates, duplicate ? 3 : 0);
        assert.deepEqual(
          textReport.rows.items.map((row: { rowNumber: number }) => row.rowNumber),
          [2, 3, 4],
        );
        assert.equal((await confirm(textId)).statusCode, 202);
        await processOne(t.db);
        const applied = (await report(textId)).summary;
        assert.equal(applied.status, 'completed');
        assert.equal(applied.imported, duplicate ? 0 : 3);
        assert.equal(applied.skipped, duplicate ? 3 : 0);
      }
      // Historical V1 arrays and V2 five-sheet reports both remain confirmable.
      for (const format of [1, 2])
        for (const queued of [false, true]) {
          const response = await upload(bytes);
          const legacyId = (await response.json()).id;
          await processOne(t.db);
          if (queued) assert.equal((await confirm(legacyId, 'keep')).statusCode, 202);
          if (format === 1) {
            await t.db.pool.query(
              "UPDATE question_import_rows SET row_number=row_number+100,errors=errors->'errors' WHERE import_id=$1",
              [legacyId],
            );
          } else {
            await t.db.pool.query(
              `UPDATE question_import_rows SET errors=jsonb_set(jsonb_set(errors,'{sheetName}',to_jsonb(CASE errors->>'questionType' WHEN 'single' THEN '单选题' WHEN 'multiple' THEN '多选题' WHEN 'boolean' THEN '判断题' WHEN 'blank' THEN '填空题' ELSE '简答题' END)),'{rowNumber}','2'::jsonb) WHERE import_id=$1`,
              [legacyId],
            );
          }
          const legacyReport = await report(legacyId);
          assert.equal(legacyReport.rows.items[0].rowNumber, format === 1 ? 101 : 2);
          assert.equal(legacyReport.rows.items[0].sheetName, format === 1 ? null : '单选题');
          assert.equal(legacyReport.rows.items[0].rowKey, format === 1 ? '101' : '1');
          assert.deepEqual(legacyReport.rows.items[0].errors, []);
          if (!queued) assert.equal((await confirm(legacyId, 'keep')).statusCode, 202);
          await processOne(t.db);
          assert.equal((await report(legacyId)).summary.imported, 5);
        }
      const paper = await t.create('/papers', {
        name: '已导入难度抽题',
        courseId: t.courseId,
        instructions: '',
      });
      const candidates = await t.request(
        `/papers/${paper}/candidates?bankId=${bank}&type=boolean&difficulty=2`,
        'GET',
        undefined,
        admin!.cookie,
      );
      assert.equal(candidates.statusCode, 200, candidates.body);
      assert.ok(
        candidates
          .json()
          .items.some(
            (q: { stem: string; difficulty: number }) =>
              q.stem === '零是偶数' && q.difficulty === 2,
          ),
      );
      const drawn = await t.request(
        `/papers/${paper}/draw`,
        'POST',
        { revision: 1, bankId: bank, type: 'boolean', difficulty: 2, count: 1, score: 1 },
        admin!.cookie,
      );
      assert.equal(drawn.statusCode, 200, drawn.body);
      const legacyBook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        legacyBook,
        XLSX.utils.aoa_to_sheet([
          ['题型', '题干'],
          ['判断', '旧格式'],
        ]),
        '题目',
      );
      const rejected = (await (await upload(workbookBytes(legacyBook))).json()).id;
      await processOne(t.db);
      assert.equal((await report(rejected)).summary.errorCode, 'INVALID_TEMPLATE');
      await t.restart();
      assert.equal((await report(atomicId)).summary.status, 'completed');
      const privateBank = await t.request(
        '/question-banks',
        'POST',
        { name: '教师导入库', courseId: t.courseId, visibility: 'private' },
        teacher!.cookie,
      );
      assert.equal(privateBank.statusCode, 201);
      // Upload using the restarted API address, then remove teaching scope before execution.
      const privateId = privateBank.json().id;
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(textBytes)]), 'revoked.xlsx');
      const teacherUpload = () =>
        fetch(
          'http://127.0.0.1:' +
            serverPort(t.app.getHttpServer()) +
            '/api/v1/question-banks/' +
            privateId +
            '/imports',
          { method: 'POST', headers: { cookie: teacher!.cookie }, body: form },
        );
      const queuedResponse = await teacherUpload();
      assert.equal(queuedResponse.status, 202);
      const queuedId = (await queuedResponse.json()).id;
      await processOne(t.db);
      const queuedConfirm = await t.request(
        `/question-banks/${privateId}/imports/${queuedId}/confirm`,
        'POST',
        { duplicatePolicy: 'skip' },
        teacher!.cookie,
      );
      assert.equal(queuedConfirm.statusCode, 202, queuedConfirm.body);
      const pending = await teacherUpload();
      assert.equal(pending.status, 202);
      const pendingId = (await pending.json()).id;
      await t.db.pool.query('DELETE FROM teaching_assignments WHERE teacher_id=$1', [teacher!.id]);
      await processOne(t.db);
      await processOne(t.db);
      assert.equal(
        (await t.db.pool.query('SELECT status FROM question_imports WHERE id=$1', [queuedId]))
          .rows[0].status,
        'failed',
      );
      assert.equal(
        (await t.db.pool.query('SELECT status FROM question_imports WHERE id=$1', [pendingId]))
          .rows[0].status,
        'failed',
      );
      assert.equal(
        (await t.db.pool.query('SELECT count(*) FROM questions WHERE bank_id=$1', [privateId]))
          .rows[0].count,
        '0',
      );
      console.log(
        'PASS template, multipart limits/CSRF, five-type preflight, duplicate policy, idempotent/recoverable atomic import, file scope, image normalization/history/integrity and restart',
      );
    } finally {
      await t.close();
    }
  });
});
