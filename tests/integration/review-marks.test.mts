import { withResources } from '../support/vitest.mts';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isolatedDatabase } from '../support/database-fixture.mts';
import { attemptFixture } from '../support/attempts-fixture.mts';
import {
  MIGRATIONS,
  migrate,
  readiness,
  finishExpiredAttempts,
} from '../../packages/db/dist/index.js';

test('review-marks：完整业务流程与失败保护', async () => {
  return withResources(async () => {
    const upgrade = await isolatedDatabase();
    try {
      await upgrade.db.pool.query(
        'CREATE TABLE schema_migrations(version integer PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())',
      );
      const fixture = (name: string) =>
        readFileSync(new URL('../fixtures/migrations/' + name, import.meta.url), 'utf8');
      const released = JSON.parse(fixture('through-v11.json')) as {
        commit: string;
        migrations: { version: number; checksum: string }[];
      };
      assert.equal(released.migrations.length, 11);
      assert.deepEqual(
        MIGRATIONS.slice(0, 11).map(({ version, checksum }) => ({ version, checksum })),
        released.migrations,
        'released SQL checksums from ' + released.commit,
      );
      const releasedSql = fixture('v11.sql');
      const releasedV11 = {
        version: 11,
        sql: releasedSql,
        checksum: createHash('sha256').update(releasedSql).digest('hex'),
      };
      assert.equal(released.migrations[10]!.checksum, releasedV11.checksum, 'V11 fixture checksum');
      for (const migration of [...MIGRATIONS.slice(0, 10), releasedV11]) {
        await upgrade.db.pool.query(migration.sql);
        await upgrade.db.pool.query(
          'INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',
          [migration.version, migration.checksum],
        );
      }
      const before = (
        await upgrade.db.pool.query(
          'SELECT version,checksum FROM schema_migrations ORDER BY version',
        )
      ).rows;
      await Promise.all([migrate(upgrade.db), migrate(upgrade.db)]);
      await migrate(upgrade.db);
      assert.ok(await readiness(upgrade.db));
      assert.deepEqual(
        (
          await upgrade.db.pool.query(
            'SELECT version,checksum FROM schema_migrations WHERE version<=11 ORDER BY version',
          )
        ).rows,
        before,
      );
      assert.equal(
        (await upgrade.db.pool.query('SELECT count(*) FROM attempt_review_marks')).rows[0].count,
        '0',
      );
    } finally {
      await upgrade.close();
    }

    const t = await attemptFixture();
    try {
      await t.open();
      const cookie = t.people.student!.cookie;
      const start = await t.request(`/my-exams/${t.examId}/start`, 'POST', {}, cookie);
      assert.equal(start.statusCode, 200, start.body);
      const id = start.json().id;
      const base = `/attempts/${id}`;
      const request = (url: string, method = 'GET', body?: object, auth = cookie) =>
        t.request(url, method, body, auth);
      const original = (await request(base)).json();
      assert.ok(
        original.items.every(
          (i: { reviewMarked: boolean; reviewRevision: number }) =>
            !i.reviewMarked && i.reviewRevision === 0,
        ),
      );
      const route = `${base}/questions/1/review-mark`;
      const mark = { revision: 0, mutationId: randomUUID(), marked: true };
      assert.equal((await request(route, 'PUT', mark, t.second.cookie)).statusCode, 404);
      assert.equal(
        (await request(`${base}/questions/200/review-mark`, 'PUT', mark)).statusCode,
        404,
      );
      assert.equal((await request(route, 'PUT', { ...mark, marked: 'true' })).statusCode, 400);
      const saved = await request(route, 'PUT', mark);
      assert.equal(saved.statusCode, 200, saved.body);
      assert.equal(saved.json().revision, 1);
      assert.equal((await request(route, 'PUT', mark)).json().revision, 1);
      assert.equal(
        (await request(route, 'PUT', { ...mark, marked: false })).json().code,
        'REVIEW_MUTATION_REUSED',
      );
      assert.equal(
        (await request(route, 'PUT', { ...mark, mutationId: randomUUID() })).json().code,
        'REVIEW_CONFLICT',
      );
      const races = await Promise.all(
        [false, true].map((marked) =>
          request(route, 'PUT', { revision: 1, mutationId: randomUUID(), marked }),
        ),
      );
      assert.deepEqual(races.map((r) => r.statusCode).sort(), [200, 409]);
      assert.equal((await request(route, 'PUT', mark)).json().revision, 1, '旧请求重试也应幂等');
      const detail = (await request(base)).json();
      assert.equal(detail.items[0].reviewRevision, 2);
      assert.equal(detail.revision, original.revision);
      assert.equal(detail.answeredCount, original.answeredCount);
      assert.equal((await request(`${base}/questions/1`)).json().answer, null);
      assert.equal(
        (await request(`${base}/submit`, 'POST', { revision: detail.revision })).statusCode,
        200,
      );
      assert.equal(
        (
          await request(route, 'PUT', { revision: 2, mutationId: randomUUID(), marked: true })
        ).json().code,
        'ATTEMPT_CLOSED',
      );
      await assert.rejects(
        t.db.pool.query('UPDATE attempt_review_marks SET marked=false WHERE attempt_id=$1', [id]),
        /ATTEMPT_CLOSED/,
      );
      const timed = await request(`/my-exams/${t.examId}/start`, 'POST', {}, t.second.cookie);
      assert.equal(timed.statusCode, 200, timed.body);
      const timedId = timed.json().id;
      const c = await t.db.pool.connect();
      try {
        await c.query('BEGIN');
        await c.query('ALTER TABLE exam_attempts DISABLE TRIGGER exam_attempts_guard');
        await c.query(
          "UPDATE exam_attempts SET started_at=clock_timestamp()-interval '10 seconds',license_not_before=clock_timestamp()-interval '11 seconds',deadline_at=clock_timestamp()-interval '1 second' WHERE id=$1",
          [timedId],
        );
        await c.query('ALTER TABLE exam_attempts ENABLE TRIGGER exam_attempts_guard');
        await c.query('COMMIT');
      } catch (error) {
        await c.query('ROLLBACK');
        throw error;
      } finally {
        c.release();
      }
      const [late] = await Promise.all([
        request(
          `/attempts/${timedId}/questions/1/review-mark`,
          'PUT',
          { revision: 0, mutationId: randomUUID(), marked: true },
          t.second.cookie,
        ),
        finishExpiredAttempts(t.db),
      ]);
      assert.equal(late.json().code, 'ATTEMPT_CLOSED');
      assert.equal(
        (await t.db.pool.query('SELECT status FROM exam_attempts WHERE id=$1', [timedId])).rows[0]
          .status,
        'submitted',
      );
      assert.equal(
        (await t.db.pool.query('SELECT 1 FROM attempt_review_marks WHERE attempt_id=$1', [timedId]))
          .rowCount,
        0,
      );
      console.log(
        'PASS V11 upgrade, defaults, review marks ownership, validation, idempotency, concurrency, answer independence and submitted immutability',
      );
    } finally {
      await t.close();
    }
  });
});
