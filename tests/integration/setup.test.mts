import { withResources } from '../support/vitest.mts';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createTestApp as createApp } from '../support/app.mts';
import {
  migrate,
  BootstrapRepository,
  digestToken,
  BOOTSTRAP_FILE_LOCK,
  SCHEMA_VERSION,
} from '../../packages/db/dist/index.js';
import { isolatedDatabase } from '../support/database-fixture.mts';

test('setup：完整业务流程与失败保护', async () => {
  return withResources(async () => {
    const t = await isolatedDatabase();
    let app;
    try {
      await migrate(t.db);
      app = await createApp(t.config);
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      const api = app.getHttpAdapter().getInstance();
      assert.equal(
        (await api.inject({ url: '/health/ready' })).json().schemaVersion,
        SCHEMA_VERSION,
      );
      const token = randomBytes(32).toString('hex');
      const tokenFileConnection = await t.db.pool.connect();
      try {
        await tokenFileConnection.query('SELECT pg_advisory_lock($1)', [BOOTSTRAP_FILE_LOCK]);
        // The real token-file lock must allow the repository's second connection
        // through the shared runtime/maintenance gate during first installation.
        await new BootstrapRepository(t.db).issue(
          digestToken(token),
          new Date(Date.now() + 60000),
          {
            requestId: 'setup-http-test',
          },
        );
      } finally {
        await tokenFileConnection.query('SELECT pg_advisory_unlock($1)', [BOOTSTRAP_FILE_LOCK]);
        tokenFileConnection.release();
      }
      const payload = {
        username: ' Admin ',
        displayName: '管理员',
        password: 'test password phrase',
      };
      assert.equal(
        (
          await api.inject({
            method: 'POST',
            url: '/api/v1/setup/administrator',
            remoteAddress: '192.168.1.20',
            payload,
            headers: { authorization: 'Bearer ' + token },
          })
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await api.inject({
            method: 'POST',
            url: '/api/v1/setup/administrator',
            payload,
            headers: { authorization: 'Bearer ' + token, origin: 'https://untrusted.example' },
          })
        ).statusCode,
        403,
      );
      const r = await api.inject({
        method: 'POST',
        url: '/api/v1/setup/administrator',
        payload,
        headers: { authorization: 'Bearer ' + token },
      });
      assert.equal(r.statusCode, 201, r.body);
      assert.equal(
        (await api.inject({ url: '/api/v1/setup/status' })).json().adminInitialized,
        true,
      );
      assert.equal(
        (
          await api.inject({
            method: 'POST',
            url: '/api/v1/setup/administrator',
            payload,
            headers: { authorization: 'Bearer ' + token },
          })
        ).statusCode,
        409,
      );
      assert.equal((await t.db.pool.query('SELECT username FROM users')).rows[0].username, 'admin');
      const hash = (await t.db.pool.query('SELECT password_hash FROM user_credentials')).rows[0]
        .password_hash;
      assert.ok(hash.includes('scrypt'));
      console.log(
        'PASS real setup HTTP, remote/CSRF rejection, official scrypt, normalized username and replay rejection',
      );
    } finally {
      await app?.close();
      await t.close();
    }
  });
});
