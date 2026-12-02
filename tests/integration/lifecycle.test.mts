import { withResources } from '../support/vitest.mts';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  MIGRATIONS,
  SCHEMA_VERSION,
  migrate,
  grantRuntimeAccess,
} from '../../packages/db/dist/index.js';
import { isolatedDatabase } from '../support/database-fixture.mts';
import { examFixture } from '../support/exams-fixture.mts';
import { randomUUID } from 'node:crypto';

test('lifecycle：回收归档、历史引用保护与批量回滚流程', async () => {
  return withResources(async () => {
    const previous = execFileSync('git', ['show', 'e42a555:packages/db/src/migrations.ts'], {
      encoding: 'utf8',
    });
    for (const m of MIGRATIONS.slice(0, 10))
      assert.ok(previous.includes(m.sql), `V${m.version} SQL unchanged`);
    const upgrade = await isolatedDatabase();
    try {
      await upgrade.db.pool.query(
        'CREATE TABLE schema_migrations(version integer PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())',
      );
      for (const m of MIGRATIONS.slice(0, 10)) {
        await upgrade.db.pool.query(m.sql);
        await upgrade.db.pool.query(
          'INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',
          [m.version, m.checksum],
        );
      }
      await Promise.all([migrate(upgrade.db), migrate(upgrade.db)]);
      await migrate(upgrade.db);
      assert.equal(
        (await upgrade.db.pool.query('SELECT max(version) AS v FROM schema_migrations')).rows[0].v,
        SCHEMA_VERSION,
      );
    } finally {
      await upgrade.close();
    }
    const t = await examFixture();
    const admin = t.people.admin!,
      teacher = t.people.teacher!,
      other = t.people.other!,
      student = t.people.student!;
    const req = (url: string, method = 'GET', body?: object, cookie = admin.cookie) =>
      t.request(url, method, body, cookie);
    const ok = async (url: string, body: object, cookie = admin.cookie) => {
      const r = await req(url, 'POST', body, cookie);
      assert.equal(r.statusCode, 204, r.body);
    };
    const get = async (url: string) => (await req(url)).json();
    try {
      const bankRoute = '/question-banks/' + t.bank;
      const q = (await get(bankRoute + '/questions')).items[0];
      const item = { id: q.id, revision: q.revision };
      const endpoint = bankRoute + '/questions/lifecycle';
      const checkReadOnly = async () => {
        for (const action of ['delete', 'restore', 'archive']) {
          const denied = await req(endpoint, 'POST', { action, items: [item] });
          assert.equal(denied.statusCode, 409, denied.body);
          assert.equal(denied.json().code, 'BANK_READ_ONLY');
        }
        assert.deepEqual(
          (
            await t.db.pool.query('SELECT deleted,archived,revision FROM questions WHERE id=$1', [
              item.id,
            ])
          ).rows,
          [{ deleted: false, archived: false, revision: item.revision }],
        );
      };
      const originalBank = await get(bankRoute);
      const values = { name: originalBank.name, description: originalBank.description };
      const patchBank = (changes: object) => req(bankRoute, 'PATCH', changes);
      assert.equal(
        (await patchBank({ ...values, archived: true, revision: originalBank.revision }))
          .statusCode,
        204,
      );
      const archivedBank = await get(bankRoute);
      await checkReadOnly();
      for (const archived of [true, false]) {
        for (const change of [{ name: '替换归档名称' }, { description: '替换说明' }]) {
          const rejected = await patchBank({
            ...values,
            ...change,
            archived,
            revision: archivedBank.revision,
          });
          assert.equal(rejected.statusCode, 409);
          assert.equal(rejected.json().code, 'BANK_READ_ONLY');
        }
      }
      assert.deepEqual(await get(bankRoute), archivedBank);
      assert.equal(
        (await patchBank({ ...values, archived: false, revision: archivedBank.revision }))
          .statusCode,
        204,
      );
      const restoredBank = await get(bankRoute);
      assert.equal(
        (
          await patchBank({
            ...values,
            description: '恢复后修改',
            archived: false,
            revision: restoredBank.revision,
          })
        ).statusCode,
        204,
      );
      assert.equal((await get(bankRoute)).description, '恢复后修改');
      const availableCourses = async () =>
        (await get('/question-banks/courses')).items.map((course: { id: string }) => course.id);
      assert.ok((await availableCourses()).includes(t.courseId));
      await t.db.pool.query('UPDATE courses SET enabled=false WHERE id=$1', [t.courseId]);
      await checkReadOnly();
      assert.ok(!(await availableCourses()).includes(t.courseId));
      await t.db.pool.query('UPDATE courses SET enabled=true WHERE id=$1', [t.courseId]);
      assert.ok((await availableCourses()).includes(t.courseId));
      assert.equal(
        (await req(endpoint, 'POST', { action: 'delete', items: [item] }, student.cookie))
          .statusCode,
        403,
      );
      assert.equal(
        (await req(endpoint, 'POST', { action: 'delete', items: [item] }, teacher.cookie))
          .statusCode,
        403,
      );
      assert.equal(
        (await req(endpoint, 'POST', { action: 'delete', items: [item], arbitrary: true }))
          .statusCode,
        400,
      );
      await ok(endpoint, { action: 'delete', items: [item] });
      assert.equal((await get(bankRoute + '/questions')).total, 0);
      assert.equal((await get(bankRoute + '/questions?deleted=true')).total, 1);
      assert.equal(
        (await get('/papers/' + t.paperId)).items.length,
        1,
        'frozen snapshot remains readable',
      );
      const draft = await t.create('/papers', { name: '草稿删除', courseId: t.courseId });
      const draw = await req('/papers/' + draft + '/draw', 'POST', {
        revision: 1,
        bankId: t.bank,
        type: 'boolean',
        count: 1,
        score: 5,
      });
      assert.equal(draw.statusCode, 409, draw.body);
      assert.equal(
        (await req(endpoint, 'POST', { action: 'restore', items: [item] })).statusCode,
        409,
        'stale revision rejected',
      );
      await ok(endpoint, { action: 'restore', items: [{ ...item, revision: 2 }] });
      const q2 = await t.create(bankRoute + '/questions', {
        stem: '第二题',
        content: { type: 'boolean', answer: false },
        difficulty: 3,
        explanation: '',
        tags: [],
        knowledgePoints: [],
      });
      assert.equal(
        (
          await req(endpoint, 'POST', {
            action: 'delete',
            items: [
              { ...item, revision: 3 },
              { id: q2, revision: 99 },
            ],
          })
        ).statusCode,
        409,
      );
      assert.equal((await get(bankRoute + '/questions')).total, 2, 'batch rollback');
      await ok(endpoint, {
        action: 'archive',
        items: [
          { ...item, revision: 3 },
          { id: q2, revision: 1 },
        ],
      });
      const bank = await get(bankRoute);
      await ok(bankRoute + '/lifecycle', { action: 'delete', revision: bank.revision });
      assert.equal(
        (await get('/question-banks')).items.some((b: { id: string }) => b.id === t.bank),
        false,
      );
      assert.equal(
        (await get('/question-banks?deleted=true')).items.some(
          (b: { id: string }) => b.id === t.bank,
        ),
        true,
      );
      assert.equal(
        (
          await req(bankRoute + '/questions', 'POST', {
            stem: 'blocked',
            content: { type: 'boolean', answer: true },
            difficulty: 3,
            explanation: '',
            tags: [],
            knowledgePoints: [],
          })
        ).statusCode,
        409,
      );
      await ok(bankRoute + '/lifecycle', { action: 'restore', revision: bank.revision + 1 });
      await ok('/papers/' + draft + '/lifecycle', { action: 'delete', revision: 1 });
      assert.equal((await req('/papers/' + draft)).statusCode, 404);
      const frozen = await get('/papers/' + t.paperId);
      assert.equal(
        (
          await req('/papers/' + t.paperId + '/lifecycle', 'POST', {
            action: 'delete',
            revision: frozen.revision,
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await req(
            '/papers/' + t.paperId + '/lifecycle',
            'POST',
            { action: 'archive', revision: frozen.revision },
            other.cookie,
          )
        ).statusCode,
        404,
      );
      await ok('/papers/' + t.paperId + '/lifecycle', {
        action: 'archive',
        revision: frozen.revision,
        stateRevision: 0,
      });
      assert.equal(
        (await get('/papers')).items.some((p: { id: string }) => p.id === t.paperId),
        false,
      );
      assert.equal(
        (await get('/papers?archived=true')).items.some((p: { id: string }) => p.id === t.paperId),
        true,
      );
      assert.equal(
        (await get('/exams/choices/papers')).items.some(
          (p: { id: string }) => p.id === frozen.frozenVersionId,
        ),
        false,
      );
      assert.equal(
        (
          await req('/papers/' + t.paperId + '/lifecycle', 'POST', {
            action: 'unarchive',
            revision: frozen.revision,
            stateRevision: 0,
          })
        ).statusCode,
        409,
      );
      await ok('/papers/' + t.paperId + '/lifecycle', {
        action: 'unarchive',
        revision: frozen.revision,
        stateRevision: 1,
      });
      const exam = await t.create('/exams', t.input);
      await ok('/exams/' + exam + '/lifecycle', { action: 'delete', revision: 1 });
      assert.equal((await req('/exams/' + exam)).statusCode, 404);
      const published = await t.create('/exams', t.input);
      await t.activate();
      assert.equal(
        (await req('/exams/' + published + '/publish', 'POST', { revision: 1 })).statusCode,
        200,
      );
      const pub = await get('/exams/' + published);
      assert.equal(
        (
          await req('/exams/' + published + '/lifecycle', 'POST', {
            action: 'delete',
            revision: pub.revision,
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await req('/exams/' + published + '/lifecycle', 'POST', {
            action: 'archive',
            revision: pub.revision,
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await req('/exams/' + published + '/cancel', 'POST', {
            revision: pub.revision,
            reason: '测试取消',
          })
        ).statusCode,
        200,
      );
      const cancelled = await get('/exams/' + published);
      await ok('/exams/' + published + '/lifecycle', {
        action: 'archive',
        revision: cancelled.revision,
      });
      assert.equal(
        (await get('/exams')).items.some((e: { id: string }) => e.id === published),
        false,
      );
      assert.equal(
        (await req('/my-exams', 'GET', undefined, student.cookie))
          .json()
          .items.some((e: { id: string }) => e.id === published),
        true,
        'student visibility preserved',
      );
      await assert.rejects(
        t.db.pool.query('DELETE FROM exams WHERE id=$1', [published]),
        /IMMUTABLE/,
      );
      await assert.rejects(
        t.db.pool.query('UPDATE paper_versions SET name=$2 WHERE id=$1', [
          frozen.frozenVersionId,
          'overwrite',
        ]),
        /IMMUTABLE/,
      );
      const empty = await t.create('/admin/organizations/courses', { name: '空课程' });
      assert.equal(
        (
          await req('/admin/organizations/courses/' + empty, 'DELETE', {
            action: 'delete',
            revision: 1,
          })
        ).statusCode,
        204,
      );
      assert.equal(
        (
          await req('/admin/organizations/courses/' + t.courseId, 'DELETE', {
            action: 'delete',
            revision: 1,
          })
        ).statusCode,
        409,
      );
      const before = { teacherId: teacher.id, courseId: t.courseId, classId: t.classId };
      const after = { ...before, courseId: t.otherCourse };
      assert.equal((await req('/admin/assignments', 'PATCH', { before, after })).statusCode, 204);
      assert.equal((await req('/admin/assignments', 'PATCH', { before, after })).statusCode, 409);
      // Revocation is checked inside the transaction even for previously readable records.
      assert.equal(
        (
          await req(
            '/papers/' + t.paperId + '/lifecycle',
            'POST',
            { action: 'archive', revision: frozen.revision, stateRevision: 2 },
            teacher.cookie,
          )
        ).statusCode,
        404,
      );
      const id = randomUUID();
      await t.db.pool.query(
        "INSERT INTO question_imports(id,bank_id,actor_id,filename,source_digest,status) VALUES($1,$2,$3,'synthetic.xlsx','test','failed')",
        [id, t.bank, admin.id],
      );
      await ok(bankRoute + '/imports/' + id + '/hide', {});
      assert.equal(
        (await get(bankRoute + '/imports')).items.some((r: { id: string }) => r.id === id),
        false,
      );
      assert.equal(
        (await req(bankRoute + '/imports/' + id)).statusCode,
        200,
        'hidden report is retained',
      );
      const questionCount = (await t.db.pool.query('SELECT count(*) FROM questions')).rows[0].count;
      for (const status of ['ready', 'completed', 'failed', 'pending', 'processing', 'queued']) {
        const batch = randomUUID();
        await t.db.pool.query(
          "INSERT INTO question_imports(id,bank_id,actor_id,filename,source_digest,status) VALUES($1,$2,$3,'delete-test.xlsx','test',$4)",
          [batch, t.bank, admin.id, status],
        );
        const url = bankRoute + '/imports/' + batch;
        assert.equal((await req(url + '/hide', 'POST', {}, student.cookie)).statusCode, 403);
        assert.equal((await req(url + '/hide', 'POST', {}, other.cookie)).statusCode, 404);
        const allowed = ['ready', 'completed', 'failed'].includes(status);
        assert.equal(
          (await req(url + '/hide', 'POST', {})).statusCode,
          allowed ? 204 : 409,
          status,
        );
        assert.equal(
          (await t.db.pool.query('SELECT hidden FROM question_imports WHERE id=$1', [batch]))
            .rows[0].hidden,
          allowed,
        );
        if (allowed) {
          await ok(url + '/hide', {});
          const result = await req(url + '/confirm', 'POST', { duplicatePolicy: 'skip' });
          assert.equal(result.statusCode, 409);
          assert.equal(result.json().code, 'IMPORT_RECORD_DELETED');
        }
      }
      const competing = randomUUID();
      await t.db.pool.query(
        "INSERT INTO question_imports(id,bank_id,actor_id,filename,source_digest,status) VALUES($1,$2,$3,'concurrent.xlsx','test','ready')",
        [competing, t.bank, admin.id],
      );
      const concurrentUrl = bankRoute + '/imports/' + competing;
      const [removed, confirmed] = await Promise.all([
        req(concurrentUrl + '/hide', 'POST', {}),
        req(concurrentUrl + '/confirm', 'POST', { duplicatePolicy: 'skip' }),
      ]);
      assert.ok(
        (removed.statusCode === 204 && confirmed.statusCode === 409) ||
          (removed.statusCode === 409 && confirmed.statusCode === 202),
        `delete/confirm must serialize: ${removed.statusCode}/${confirmed.statusCode}`,
      );
      assert.equal(
        (await t.db.pool.query('SELECT count(*) FROM questions')).rows[0].count,
        questionCount,
      );
      const role = 'lifecycle_' + randomUUID().replaceAll('-', '');
      await t.db.pool.query('CREATE ROLE ' + role);
      try {
        await grantRuntimeAccess(t.db.pool, role, t.config.database.database);
        const c = await t.db.pool.connect();
        try {
          await c.query('SET ROLE ' + role);
          await assert.rejects(c.query('DELETE FROM question_versions'), /permission denied/);
        } finally {
          await c.query('RESET ROLE');
          c.release();
        }
      } finally {
        await t.db.pool.query('DROP OWNED BY ' + role);
        await t.db.pool.query('DROP ROLE ' + role);
      }
      console.log(
        'PASS V10→V11 preservation, recycle/restore, batch rollback, draft deletion, archive snapshots, student visibility, permissions, references and assignment replacement',
      );
    } finally {
      await t.close();
    }
  });
});
