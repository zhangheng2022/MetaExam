import { withResources } from '../support/vitest.mts';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { mkdtemp } from '../support/directories.mts';
import { rm, writeFile, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import type { BackupWorkflowPlatform } from '../../apps/worker/src/backup-workflow';
const require = createRequire(import.meta.url);
const { BackupWorkflow } =
  require('../../apps/worker/dist/backup-workflow.js') as typeof import('../../apps/worker/src/backup-workflow');
const { BackupOperations } =
  require('../../apps/desktop/dist/backup-operations.js') as typeof import('../../apps/desktop/src/backup-operations');
import { BackupService, transaction, workflowMarker } from '../../packages/db/dist/index.js';
import { attemptFixture } from '../support/attempts-fixture.mts';

test('backup-workflow：维护失败、服务恢复与中断恢复流程', async () => {
  return withResources(async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'MetaExam-workflow-'));
    try {
      for (const original of [
        { api: true, worker: true },
        { api: false, worker: false },
        { api: true, worker: false },
        { api: false, worker: true },
      ]) {
        const calls: string[] = [];
        const actual = { ...original };
        const p: BackupWorkflowPlatform = {
          home,
          inventory: async () => ({ ...actual }),
          preflight: async () => {},
          guard: async (a) => a(),
          change: async (s, a) => {
            calls.push(a + ':' + s);
            actual[s] = a === 'start';
          },
          health: async (expected) => {
            assert.deepEqual(actual, expected);
            calls.push('health');
          },
          recover: async () => ({ recovered: false }),
          progress: () => {},
        };
        await new BackupWorkflow(p).run({ operation: 'create', directory: home }, async () => {
          calls.push('backup');
          assert.deepEqual(actual, { api: false, worker: false });
          return 'saved';
        });
        assert.deepEqual(calls, [
          'stop:worker',
          'stop:api',
          'backup',
          ...(original.api ? ['start:api'] : []),
          ...(original.worker ? ['start:worker'] : []),
          'health',
        ]);
        assert.equal((await new BackupWorkflow(p).status()).pending, false);
        const originalInventory = p.inventory;
        p.inventory = async () => {
          throw new Error('SERVICE_STATE_UNKNOWN');
        };
        calls.length = 0;
        await assert.rejects(
          new BackupWorkflow(p).run({ operation: 'create', directory: home }, async () =>
            assert.fail('Must not run'),
          ),
          /SERVICE_STATE_UNKNOWN/,
        );
        assert.deepEqual(calls, []);
        p.inventory = originalInventory;
        const originalChange = p.change;
        p.change = async (service, action) => {
          if (service === 'worker' && action === 'stop') throw new Error('SERVICE_STOP_TIMEOUT');
          return originalChange(service, action);
        };
        await assert.rejects(
          new BackupWorkflow(p).run({ operation: 'create', directory: home }, async () =>
            assert.fail('Must not run'),
          ),
          /SERVICE_STOP_TIMEOUT/,
        );
        assert.deepEqual(actual, original);
        assert.equal((await new BackupWorkflow(p).status()).pending, false);
        p.change = originalChange;
        calls.length = 0;
        p.preflight = async () => {
          throw new Error('EXAMS_ACTIVE');
        };
        await assert.rejects(
          new BackupWorkflow(p).run({ operation: 'create', directory: home }, async () => {}),
          /EXAMS_ACTIVE/,
        );
        assert.deepEqual(calls, []);
        p.preflight = async () => {};
        await assert.rejects(
          new BackupWorkflow(p).run({ operation: 'create', directory: home }, async () => {
            throw new Error('BACKUP_SPACE_REQUIRED');
          }),
          /BACKUP_SPACE_REQUIRED/,
        );
        assert.deepEqual(actual, original);
        assert.equal((await new BackupWorkflow(p).status()).pending, false);
        p.health = async () => {
          throw new Error('SERVICE_HEALTH_FAILED');
        };
        await assert.rejects(
          new BackupWorkflow(p).run({ operation: 'create', directory: home }, async () => {}),
          /BACKUP_COMPLETE_SERVICE_FAILED/,
        );
        assert.equal(JSON.parse(await readFile(workflowMarker(home), 'utf8')).phase, 'resuming');
        calls.length = 0;
        p.health = async () => {};
        await new BackupWorkflow(p).recover();
        assert.ok(!calls.some((c: string) => c.startsWith('stop:')));
        await writeFile(path.join(home, 'maintenance.json'), '{}');
        await writeFile(
          workflowMarker(home),
          JSON.stringify({
            format: 1,
            id: '00000000-0000-4000-8000-000000000000',
            operation: 'restore',
            phase: 'operation',
            original,
            outcome: 'unknown',
          }),
        );
        p.recover = async () => {
          await unlink(path.join(home, 'maintenance.json'));
          return { recovered: true };
        };
        const recovered = await new BackupWorkflow(p).recover();
        assert.equal(recovered.interrupted, true);
        assert.deepEqual(actual, original);
      }
      let selected: string | null = null,
        confirmations = 0;
      const operations = new BackupOperations({
        authorize: async () => {},
        choose: async () => selected,
        run: async <T,>(input: object) => {
          if ('operation' in input && input.operation === 'create') confirmations++;
          return { ready: true } as T;
        },
      });
      assert.equal((await operations.create()).status, 'cancelled');
      selected = home;
      const preview = await operations.create();
      assert.equal(preview.status, 'success');
      if (preview.status !== 'success') throw new Error('PREVIEW_EXPECTED');
      operations.cancel(preview.value.previewId);
      assert.equal((await operations.confirmCreate(preview.value.previewId)).status, 'error');
      assert.equal(confirmations, 0);
      const next = await operations.create();
      assert.equal(next.status, 'success');
      if (next.status === 'success') {
        assert.equal((await operations.confirmCreate(next.value.previewId)).status, 'success');
        assert.equal((await operations.confirmCreate(next.value.previewId)).status, 'error');
      }
      assert.equal(confirmations, 1);
    } finally {
      await rm(home, { recursive: true, force: true });
    }

    const t = await attemptFixture();
    try {
      const service = new BackupService(t.config, {
        key: randomBytes(32),
        bin: path.resolve('.tools/pgsql/bin'),
        runtimeRole: t.config.database.user,
        secureDirectory: async () => {},
      });
      // Warm an existing pooled connection: the gate must protect transactions, not only new connections.
      await transaction(t.db, async (c) => c.query('SELECT 1'));
      let blocked: Promise<unknown> | undefined;
      await service.guardWorkflow(async () => {
        await service.preflight();
        blocked = transaction(t.db, async (c) =>
          c.query(
            "INSERT INTO papers(id,name,course_id,owner_id) VALUES(gen_random_uuid(),'must not persist',$1,$2)",
            [t.courseId, t.people.teacher!.id],
          ),
        );
        // Attach rejection handling before releasing the lock.
        void blocked.catch(() => {});
        await writeFile(workflowMarker(t.config.home), JSON.stringify({ phase: 'stopping' }));
      });
      await assert.rejects(blocked!, /MAINTENANCE_REQUIRED/);
      assert.equal(
        (await t.db.pool.query("SELECT 1 FROM papers WHERE name='must not persist'")).rowCount,
        0,
      );
      await unlink(workflowMarker(t.config.home));
      await t.open();
      await assert.rejects(service.preflight(), /EXAMS_ACTIVE/);
      console.log(
        'PASS backup workflow service states/order, cancellation, safe failure, health failure, interrupted recovery and real pooled transaction gate',
      );
    } finally {
      await t.close();
    }
  });
});
