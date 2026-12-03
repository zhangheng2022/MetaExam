import { randomUUID } from 'node:crypto';
import { test, vi } from 'vitest';
import assert from 'node:assert/strict';
import { withResources } from '../support/vitest.mts';
import { attemptFixture } from '../support/attempts-fixture.mts';
import { activateMachine, softwareAccessStatus } from '../../packages/db/dist/index.js';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
test('永久激活、失败不覆盖、重启、新入场门禁与设备故障续答', () =>
  withResources(async () => {
    const t = await attemptFixture();
    await t.open();
    const start = (cookie: string) =>
      t.request('/my-exams/' + t.examId + '/start', 'POST', {}, cookie);
    const current = () => softwareAccessStatus(t.db);
    await t.db.pool.query('UPDATE license_state SET activation_code=NULL WHERE id=1');
    assert.equal((await current()).state, 'unactivated');
    assert.equal((await start(t.people.student!.cookie)).statusCode, 409);
    await activateMachine(t.db, t.permanentCode);
    await activateMachine(t.db, t.permanentCode);
    await assert.rejects(activateMachine(t.db, t.permanentCode.slice(0, -1)));
    await t.restart();
    const valid = await current();
    assert.equal(valid.state, 'valid');
    assert.equal(valid.maxConcurrentAttempts, null);
    assert.equal(valid.expiresAt, null);
    const student = t.people.student!.cookie,
      admission = await start(student);
    assert.equal(admission.statusCode, 200, admission.body);
    const id = admission.json().id;
    const fingerprint = require('../../packages/db/dist/fingerprint.js');
    const reader = vi.spyOn(fingerprint, 'activationDevice');
    const originalPath = process.env.PATH;
    try {
      // Remove PowerShell only from this isolated API process's executable search path.
      // The production collector must actually fail to spawn its hardware reader.
      process.env.PATH = process.env.SystemRoot + '/System32';
      await assert.rejects(fingerprint.activationDevice(), /DEVICE_UNAVAILABLE/);
      reader.mockClear();
      assert.equal((await start(student)).json().id, id);
      assert.equal(reader.mock.calls.length, 0);
      const question = await t.request(
        '/attempts/' + id + '/questions/1',
        'GET',
        undefined,
        student,
      );
      assert.equal(question.statusCode, 200);
      const saved = await t.request(
        '/attempts/' + id + '/questions/1',
        'PUT',
        { revision: 0, mutationId: randomUUID(), answer: null },
        student,
      );
      assert.equal(saved.statusCode, 200, saved.body);
      assert.equal(reader.mock.calls.length, 0);
      const other = await start(t.second.cookie);
      assert.equal(other.statusCode, 409);
      assert.equal(other.json().code, 'EXAM_DEVICE_UNAVAILABLE');
      assert.equal(
        (
          await t.request(
            '/attempts/' + id + '/submit',
            'POST',
            { revision: saved.json().attemptRevision },
            student,
          )
        ).statusCode,
        200,
      );
    } finally {
      if (originalPath === undefined) delete process.env.PATH;
      else process.env.PATH = originalPath;
      reader.mockRestore();
    }
    assert.equal((await current()).state, 'valid');
  }));
