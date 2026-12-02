import { withResources } from '../support/vitest.mts';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { attemptFixture } from '../support/attempts-fixture.mts';
import { softwareAccessStatus } from '../../packages/db/dist/index.js';

test('software-access：完整业务流程与失败保护', async () => {
  return withResources(async () => {
    const t = await attemptFixture();
    try {
      const teacher = t.people.teacher!.cookie;
      const student = t.people.student!.cookie;
      const watermark = path.join(t.config.home, 'license-watermark.json');
      const originalWatermark = readFileSync(watermark, 'utf8');
      const history = (await t.db.pool.query('SELECT count(*) FROM license_history')).rows[0].count;
      const states = [
        null,
        'malformed',
        await t.activate({ expiresAt: new Date(Date.now() - 1000).toISOString() }, false),
        await t.activate({ notBefore: new Date(Date.now() + 86400000).toISOString() }, false),
        await t.activate({ deviceHash: '0'.repeat(64) }, false),
        await t.activate({ features: ['question.core'], maxConcurrentAttempts: 1 }, false),
      ];
      // Unreadable trust/watermark and a stale instance fingerprint cannot become business gates.
      writeFileSync(t.config.trustFile, 'invalid trust file');
      writeFileSync(watermark, 'invalid watermark');
      for (const raw of states) {
        await t.db.pool.query(
          "UPDATE license_state SET raw=$1,last_trusted_at=now()+interval '1 hour' WHERE id=1",
          [raw],
        );
        const before = (await t.db.pool.query('SELECT * FROM license_state')).rows;
        const created = await t.request('/exams', 'POST', t.input, teacher);
        assert.equal(created.statusCode, 201, created.body);
        const id = created.json().id;
        const publish = await t.request(`/exams/${id}/publish`, 'POST', { revision: 1 }, teacher);
        assert.equal(publish.statusCode, 200, publish.body);
        const detail = (await t.request(`/exams/${id}`, 'GET', undefined, teacher)).json();
        assert.equal(detail.publicationCapacity, null);
        assert.equal(detail.licenseExpiresAt, null);
        // Test clock adjustment only, within the isolated database.
        const c = await t.db.pool.connect();
        try {
          await c.query('BEGIN');
          await c.query('ALTER TABLE exams DISABLE TRIGGER exams_guard');
          await c.query(
            "UPDATE exams SET starts_at=now()-interval '1 minute',ends_at=now()+interval '2 hours' WHERE id=$1",
            [id],
          );
          await c.query('ALTER TABLE exams ENABLE TRIGGER exams_guard');
          await c.query('COMMIT');
        } catch (error) {
          await c.query('ROLLBACK');
          throw error;
        } finally {
          c.release();
        }
        const endpoint = `/my-exams/${id}/start`;
        assert.equal((await t.request(endpoint, 'POST', {}, '')).statusCode, 401);
        assert.equal((await t.request(endpoint, 'POST', {}, teacher)).statusCode, 403);
        const admitted = await Promise.all(
          [student, t.second.cookie].map((cookie) => t.request(endpoint, 'POST', {}, cookie)),
        );
        for (const r of admitted) assert.equal(r.statusCode, 200, r.body);
        for (const [i, cookie] of [student, t.second.cookie].entries()) {
          const attempt = admitted[i]!.json().id;
          assert.equal((await t.request(endpoint, 'POST', {}, cookie)).json().id, attempt);
          assert.equal(
            (await t.request(`/attempts/${attempt}/questions/1`, 'GET', undefined, cookie))
              .statusCode,
            200,
          );
          assert.equal(
            (await t.request(`/attempts/${attempt}/submit`, 'POST', { revision: 0 }, cookie))
              .statusCode,
            200,
          );
        }
        assert.equal((await softwareAccessStatus(t.db)).state, 'unrestricted');
        assert.deepEqual((await t.db.pool.query('SELECT * FROM license_state')).rows, before);
      }
      await t.restart();
      assert.equal((await softwareAccessStatus(t.db)).state, 'unrestricted');
      assert.equal(
        (await t.db.pool.query('SELECT count(*) FROM license_history')).rows[0].count,
        history,
      );
      assert.equal(readFileSync(watermark, 'utf8'), 'invalid watermark');
      assert.ok(existsSync(t.config.trustFile));
      writeFileSync(watermark, originalWatermark);
      console.log(
        'PASS unrestricted publish/admission across absent, expired, future, malformed, wrong-device and restricted licenses; identity, idempotence and license data preservation',
      );
    } finally {
      await t.close();
    }
  });
});
