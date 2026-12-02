import { withResources } from '../support/vitest.mts';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { mkdtempSync } from '../support/directories.mts';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { IssuerService } from '../../apps/issuer/dist/service.js';
import { verifyLicense } from '../../packages/domain/dist/index.js';

test('issuer-flow：完整业务流程与失败保护', async () => {
  return withResources(async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'MetaExam-issuer-flow-'));
    const service = new IssuerService(home);
    function cleanup() {
      if (
        path.dirname(home) !== path.resolve(tmpdir()) ||
        !path.basename(home).startsWith('MetaExam-issuer-flow-')
      )
        throw new Error('Unsafe cleanup');
      rmSync(home, { recursive: true, force: true });
    }
    const request = {
      schemaVersion: 1,
      product: 'MetaExam',
      requestId: randomUUID(),
      installationId: randomUUID(),
      fingerprintVersion: 1,
      fingerprintMode: 'smbios',
      deviceHash: 'a'.repeat(64),
      appVersion: '0.1.40',
    };
    try {
      await service.unlock('isolated flow password 123456');
      const raw = JSON.stringify(request);
      assert.equal(service.describeRequest(raw).customerId, null);
      assert.equal(service.snapshot().customers.length, 0, 'reading does not create a customer');
      service.confirmRequest(raw, { kind: 'new', name: '同名学校' });
      const customer = service.snapshot().customers[0]!;
      assert.equal(service.describeRequest(raw).customerId, customer.id);
      service.confirmRequest(raw, { kind: 'existing', customerId: customer.id });
      assert.equal(service.snapshot().requests.length, 1);
      const before = service.snapshot();
      assert.throws(
        () => service.confirmRequest(raw, { kind: 'new', name: '不能留下半成品' }),
        /INSTANCE_MISMATCH/,
      );
      assert.deepEqual(service.snapshot(), before);
      assert.throws(
        () =>
          service.confirmRequest(JSON.stringify({ ...request, installationId: randomUUID() }), {
            kind: 'new',
            name: '冲突回滚',
          }),
        /REQUEST_CONFLICT/,
      );
      assert.deepEqual(service.snapshot(), before);
      service.confirmRequest(
        JSON.stringify({ ...request, requestId: randomUUID(), installationId: randomUUID() }),
        { kind: 'new', name: '同名学校' },
      );
      assert.equal(service.snapshot().customers.length, 2, 'same names are not merged');
      const key = await service.createKey('test');
      const trust = service.exportTrust(key.kid, '9.0.0');
      const draft = {
        requestId: request.requestId,
        kid: key.kid,
        notBefore: null,
        expiresAt: null,
        permanentConfirmed: true,
        maxConcurrentAttempts: 30,
      };
      await assert.rejects(service.preview(draft), /SEQUENCE_UNKNOWN/);
      service.confirmFirstIssue(request.installationId);
      assert.equal(
        service.snapshot().packages.length,
        0,
        'signing needs no package trust configuration',
      );
      const preview = await service.preview(draft);
      const signed = await service.confirm(preview.id, preview.operationId);
      assert.deepEqual(await service.confirm(preview.id, preview.operationId), signed);
      const license = service.license(signed.id);
      assert.throws(
        () =>
          verifyLicense(license, new Map(), {
            installationId: request.installationId,
            deviceHash: request.deviceHash,
            appVersion: request.appVersion,
          }),
        /UNKNOWN_KEY/,
        'customer verification still requires its own trusted public key',
      );
      const keys = new Map(trust.keys.map((k) => [k.kid, k.publicKey]));
      for (const appVersion of ['0.0.1', '0.1.40', '0.2.0', '20.0.0']) {
        const verified = verifyLicense(license, keys, {
          installationId: request.installationId,
          deviceHash: request.deviceHash,
          appVersion,
        });
        // Frozen v1 client's version gate: minimum lexicographic numeric version + major ceiling.
        const actual = appVersion.split('.').map(Number);
        const minimum = verified.payload.minAppVersion.split('.').map(Number);
        const difference = actual.map((n, i) => n - minimum[i]!).find((n) => n !== 0) ?? 0;
        assert.ok(
          difference >= 0 &&
            actual[0]! <= verified.payload.maxAppMajor &&
            minimum[0]! <= verified.payload.maxAppMajor,
        );
      }
      assert.equal(service.snapshot().licenses.length, 1);
      assert.equal(service.license(signed.id), license);
      assert.throws(() => service.confirmFirstIssue(request.installationId), /ALREADY_ISSUED/);
      assert.throws(
        () => service.setFloor(request.installationId, 0, '不得回退', true),
        /SEQUENCE_LOWER/,
      );
      const next = await service.preview(draft);
      service.setFloor(request.installationId, 5, '核对外部最新签发', false);
      await assert.rejects(service.confirm(next.id, next.operationId), /PREVIEW_EXPIRED/);
      const backup = await service.backup('isolated backup password 123456');
      await service.restore(backup, 'isolated backup password 123456');
      const newInstance = service
        .snapshot()
        .instances.find((i) => i.id !== request.installationId)!;
      assert.throws(() => service.confirmFirstIssue(newInstance.id), /REVIEW_REQUIRED/);
      console.log(
        'PASS request preview, atomic association, same names, first confirmation, cross-version trust, old client version gate, replay and recovery',
      );
    } finally {
      service.close();
      cleanup();
    }
  });
});
