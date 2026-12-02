import { createDatabase, type RuntimeConfig, type BackupService } from '@metaexam/db';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { loopbackUrl } from '@metaexam/node-runtime';
import { setTimeout as delay } from 'node:timers/promises';
import { ownedServiceInventory } from './manager-maintenance';
import { runWindowsPowerShell as ps } from './windows-powershell';
import type { BackupWorkflowPlatform, BusinessServices } from './backup-workflow';

export function backupPlatform(
  runtime: RuntimeConfig,
  service: BackupService,
  root?: string,
): BackupWorkflowPlatform {
  const names = { api: 'MetaExam.Api', worker: 'MetaExam.Worker' } as const;
  let workerSince = new Date().toISOString();
  const inventory = async (): Promise<BusinessServices> => {
    for (const name of ['upgrade-pending.json', 'repair-pending.json']) {
      try {
        await stat(path.join(runtime.home, '..', name));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw error;
      }
      throw new Error('MAINTENANCE_REQUIRED');
    }
    // Development never controls SCM services. The backup engine still rejects live ordinary connections.
    if (!root) return { api: false, worker: false };
    if (process.platform !== 'win32' || runtime.database.user !== 'metaexam_app')
      throw new Error('SERVICE_OWNERSHIP');
    const rows = await ownedServiceInventory(root);
    if (rows.find((r) => r.Name === 'MetaExam.Postgres')?.State !== 'Running')
      throw new Error('DATABASE_UNAVAILABLE');
    if (rows.some((r) => !['Running', 'Stopped'].includes(r.State)))
      throw new Error('SERVICE_STATE_UNKNOWN');
    return {
      api: rows.find((r) => r.Name === names.api)!.State === 'Running',
      worker: rows.find((r) => r.Name === names.worker)!.State === 'Running',
    };
  };
  return {
    home: runtime.home,
    inventory,
    preflight: async (selection) => {
      if (selection.operation === 'create') return service.preflight(selection.directory);
      await service.preflight();
      if ((await service.preview(selection.directory)).id !== selection.id)
        throw new Error('BACKUP_CHANGED');
    },
    guard: (action) => service.guardWorkflow(action),
    recover: () => service.recover(),
    change: async (key, action) => {
      if (!root) return;
      await ownedServiceInventory(root);
      const name = names[key],
        target = action === 'start' ? 'Running' : 'Stopped';
      if (key === 'worker' && action === 'start') workerSince = new Date().toISOString();
      await ps(
        `$s=Get-Service '${name}'; if($s.Status -ne '${target}') { ${action === 'start' ? 'Start' : 'Stop'}-Service '${name}' }; $s.WaitForStatus('${target}',[TimeSpan]::FromSeconds(60))`,
        65000,
      );
    },
    health: async (original) => {
      for (let i = 0; i < 30; i++) {
        const db = createDatabase(runtime);
        try {
          await db.pool.query('SELECT 1');
          const actual = await inventory();
          if (actual.api !== original.api || actual.worker !== original.worker)
            throw new Error('SERVICE_HEALTH_FAILED');
          if (original.api) {
            const response = await fetch(loopbackUrl(runtime.api.port, 'status'), {
              redirect: 'error',
              signal: AbortSignal.timeout(2500),
            });
            const text = await response.text();
            if (!response.ok || text.length > 16384) throw new Error('SERVICE_HEALTH_FAILED');
            const status = JSON.parse(text) as { product?: string; database?: string };
            if (status.product !== 'MetaExam' || status.database !== 'ready')
              throw new Error('SERVICE_HEALTH_FAILED');
          }
          if (
            original.worker &&
            !(
              await db.pool.query(
                'SELECT 1 FROM worker_heartbeat WHERE id=1 AND seen_at >= $1::timestamptz',
                [workerSince],
              )
            ).rowCount
          )
            throw new Error('SERVICE_HEALTH_FAILED');
          return;
        } catch {
          if (i === 29) throw new Error('SERVICE_HEALTH_FAILED');
        } finally {
          await db.pool.end();
        }
        await delay(1000);
      }
    },
    progress: (step) => process.stdout.write(JSON.stringify({ progress: step }) + '\n'),
  };
}
