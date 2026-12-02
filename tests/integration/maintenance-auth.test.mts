import { test, expect } from 'vitest';
import { withResources } from '../support/vitest.mts';
import { isolatedDatabase } from '../support/database-fixture.mts';
import { createTestApp } from '../support/app.mts';
import { Runtime } from '../../apps/api/dist/database/database.module.js';
import { migrate } from '../../packages/db/dist/index.js';
import { maintenanceProof } from '../../packages/node-runtime/src/maintenance';

test('维护认证：外网拒绝、一次性证明、原令牌兼容与进行中入场保护', () =>
  withResources(async () => {
    const fixture = await isolatedDatabase();
    await migrate(fixture.db);
    const app = await createTestApp(fixture.config);
    await app.init();
    const server = app.getHttpAdapter().getInstance();
    const runtime = app.get(Runtime);
    runtime.admissions = 1;
    const challenge = '/api/v1/maintenance/challenge';
    const stop = '/api/v1/maintenance/stop';
    const remote = await server.inject({ url: challenge, remoteAddress: '192.0.2.10' });
    expect(remote.statusCode).toBe(403);
    const issued = await server.inject({ url: challenge });
    expect(issued.statusCode).toBe(200);
    const nonce: string = issued.json().nonce;
    const authorization =
      'MetaExam-HMAC ' + nonce + ':' + maintenanceProof(fixture.config.api.managementToken, nonce);
    expect(
      (
        await server.inject({
          method: 'POST',
          url: stop,
          headers: { authorization },
          remoteAddress: '192.0.2.10',
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await server.inject({ method: 'POST', url: stop, headers: { authorization } })).statusCode,
    ).toBe(409);
    expect(
      (await server.inject({ method: 'POST', url: stop, headers: { authorization } })).statusCode,
    ).toBe(403);
    expect(
      (
        await server.inject({
          method: 'POST',
          url: stop,
          headers: { authorization: 'Bearer ' + fixture.config.api.managementToken },
        })
      ).statusCode,
    ).toBe(409);
    expect((await server.inject({ method: 'POST', url: stop })).statusCode).toBe(403);
    for (let i = 0; i < 64; i++)
      expect((await server.inject({ url: challenge })).statusCode).toBe(200);
    expect((await server.inject({ url: challenge })).statusCode).toBe(429);
  }));
