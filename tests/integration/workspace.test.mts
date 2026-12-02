import { withResources } from '../support/vitest.mts';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { gradingFixture } from '../support/grading-fixture.mts';
import { gradeNextAttempt } from '../../packages/db/dist/index.js';

test('workspace：完整业务流程与失败保护', async () => {
  return withResources(async () => {
    const t = await gradingFixture();
    try {
      const summary = async (person: string) => {
        const response = await t.request('/workspace', 'GET', undefined, t.people[person]!.cookie);
        assert.equal(response.statusCode, 200, response.body);
        return response.json();
      };
      assert.equal((await t.request('/workspace', 'GET', undefined, '')).statusCode, 401);
      assert.deepEqual(
        (await summary('student')).groups.map((g: { key: string }) => g.key),
        ['student-exams'],
      );
      assert.equal((await summary('student')).groups[0].total, 0); // Already submitted.
      await gradeNextAttempt(t.db);
      for (let i = 0; i < 7; i++) {
        const response = await t.request(
          '/papers',
          'POST',
          { name: '工作台草稿 ' + i, courseId: t.courseId },
          t.people.teacher!.cookie,
        );
        assert.equal(response.statusCode, 201, response.body);
      }
      const teacher = await summary('teacher');
      assert.equal(
        teacher.groups.find((g: { key: string }) => g.key === 'grading').items[0].id,
        t.examId,
      );
      const drafts = teacher.groups.find((g: { key: string }) => g.key === 'paper-drafts');
      assert.equal(drafts.total, 7);
      assert.equal(drafts.items.length, 5);
      assert.ok(!JSON.stringify(teacher).includes('answer'));
      assert.ok((await summary('other')).groups.every((g: { total: number }) => g.total === 0));
      await t.db.pool.query("INSERT INTO user_roles(user_id,role_code) VALUES($1,'teacher')", [
        t.people.admin!.id,
      ]);
      const admin = await summary('admin');
      assert.equal(admin.groups.filter((g: { key: string }) => g.key === 'grading').length, 1);
      assert.ok(admin.groups.every((g: { audience: string }) => g.audience === 'admin'));
      await t.db.pool.query('DELETE FROM teaching_assignments WHERE teacher_id=$1', [
        t.people.teacher!.id,
      ]);
      assert.ok((await summary('teacher')).groups.every((g: { total: number }) => g.total === 0));
      await t.db.pool.query(
        'UPDATE user_credentials SET must_change_password=true WHERE user_id=$1',
        [t.people.teacher!.id],
      );
      assert.equal(
        (await t.request('/workspace', 'GET', undefined, t.people.teacher!.cookie)).statusCode,
        403,
      );
      console.log(
        'PASS workspace roles, five-item cap, totals, submitted exclusion, multi-role deduplication, revoked teaching and forced password change',
      );
    } finally {
      await t.close();
    }
  });
});
