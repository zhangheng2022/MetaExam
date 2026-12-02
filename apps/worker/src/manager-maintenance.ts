import { stat } from 'node:fs/promises';
import path from 'node:path';
import { loopbackUrl } from '@metaexam/node-runtime';
import { setTimeout as delay } from 'node:timers/promises';
import { createDatabase, loadConfig, requireAdministrator } from '@metaexam/db';
import type { ManagerService, ServiceAction } from '@metaexam/contracts';
import { installationLock } from './installation-lock';
import { controlServices, serviceNames } from './service-control';
import { runWindowsPowerShell as ps } from './windows-powershell';

interface WindowsService {
  Name: string;
  State: string;
  PathName: string;
  StartName: string;
}
async function inventory(): Promise<WindowsService[]> {
  const raw = JSON.parse(
    (await ps(
      "ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Service -Filter \"Name='MetaExam.Postgres' OR Name='MetaExam.Api' OR Name='MetaExam.Worker'\" | Select-Object Name,State,PathName,StartName)",
    )) || '[]',
  );
  if (!Array.isArray(raw)) throw new Error('SERVICE_QUERY_FAILED');
  return raw;
}
export async function ownedServiceInventory(root: string) {
  const list = await inventory();
  if (list.length !== 3) throw new Error('SERVICE_OWNERSHIP');
  for (const name of serviceNames) {
    const row = list.find((item) => item.Name === name);
    if (
      !row ||
      row.PathName.replace(/^"|"$/g, '').toLowerCase() !==
        path.join(root, 'services', name + '.exe').toLowerCase() ||
      row.StartName.toLowerCase() !== ('NT SERVICE\\' + name).toLowerCase()
    )
      throw new Error('SERVICE_OWNERSHIP');
  }
  return list;
}
async function absent(file: string) {
  try {
    await stat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw new Error('MAINTENANCE_REQUIRED', { cause: error });
  }
  throw new Error('MAINTENANCE_REQUIRED');
}
export async function runManagerMaintenance(operation: string) {
  if (operation === 'status') {
    const list = await inventory();
    return serviceNames.map((name): ManagerService => {
      const row = list.find((item) => item.Name === name);
      return {
        name,
        state: !row
          ? 'missing'
          : row.State === 'Running'
            ? 'running'
            : row.State === 'Stopped'
              ? 'stopped'
              : /Pending/.test(row.State)
                ? 'pending'
                : 'unknown',
      };
    });
  }
  requireAdministrator();
  if (!['database', 'password', 'check', 'start', 'stop', 'restart'].includes(operation))
    throw new Error('INVALID_REQUEST');
  const config = loadConfig();
  const root = process.env.METAEXAM_INSTALL_ROOT;
  if (root && config.database.user !== 'metaexam_app') throw new Error('INVALID_CONFIGURATION');
  if (operation === 'database') {
    const { host, port, database, user } = config.database;
    return { host, port, database, user };
  }
  if (operation === 'password') {
    if (config.database.user !== 'metaexam_app') throw new Error('INVALID_CONFIGURATION');
    return config.database.password;
  }
  const check = async (since?: string) => {
    const db = createDatabase(config);
    try {
      const client = await db.pool.connect();
      try {
        await client.query('SET statement_timeout=2500');
        await client.query('SELECT 1');
        if (since) {
          const heartbeat = await client.query<{ fresh: boolean }>(
            'SELECT seen_at >= $1::timestamptz AS fresh FROM worker_heartbeat WHERE id=1',
            [since],
          );
          return heartbeat.rows[0]?.fresh === true;
        }
        return true;
      } finally {
        client.release(true);
      }
    } finally {
      await db.pool.end();
    }
  };
  if (operation === 'check') {
    await check();
    return null;
  }
  if (!root || process.platform !== 'win32') throw new Error('SERVICES_UNSUPPORTED');
  const unlock = await installationLock(config.home);
  let workerSince = new Date().toISOString();
  try {
    for (const file of ['upgrade-pending.json', 'repair-pending.json'])
      await absent(path.join(config.home, '..', file));
    await absent(path.join(config.home, 'maintenance.json'));
    await absent(path.join(config.home, 'backup-workflow.json'));
    await controlServices(operation as ServiceAction, {
      validate: async () => {
        const list = await inventory();
        if (list.length !== 3) throw new Error('SERVICE_OWNERSHIP');
        for (const name of serviceNames) {
          const row = list.find((item) => item.Name === name);
          if (
            !row ||
            row.PathName.replace(/^"|"$/g, '').toLowerCase() !==
              path.join(root, 'services', name + '.exe').toLowerCase() ||
            row.StartName.toLowerCase() !== ('NT SERVICE\\' + name).toLowerCase()
          )
            throw new Error('SERVICE_OWNERSHIP');
        }
      },
      change: async (name, action) => {
        if (name === 'MetaExam.Worker' && action === 'start')
          workerSince = new Date().toISOString();
        const target = action === 'start' ? 'Running' : 'Stopped';
        await ps(
          `$s=Get-Service '${name}'; if($s.Status -ne '${target}') { ${action === 'start' ? 'Start' : 'Stop'}-Service '${name}' }; $s.WaitForStatus('${target}',[TimeSpan]::FromSeconds(60))`,
          65000,
        );
      },
      databaseReady: async () => {
        for (let i = 0; i < 30; i++) {
          try {
            await check();
            return;
          } catch {
            if (i === 29) throw new Error('DATABASE_UNAVAILABLE');
          }
          await delay(1000);
        }
      },
      healthy: async () => {
        for (let i = 0; i < 45; i++) {
          try {
            const response = await fetch(loopbackUrl(config.api.port, 'status'), {
              redirect: 'error',
              signal: AbortSignal.timeout(2000),
            });
            const text = await response.text();
            if (text.length > 16384) throw new Error('INVALID_RESPONSE');
            const status = JSON.parse(text) as {
              product?: string;
              database?: string;
              worker?: string;
            };
            if (
              response.ok &&
              status.product === 'MetaExam' &&
              status.database === 'ready' &&
              status.worker === 'online' &&
              (await inventory()).every((s) => s.State === 'Running') &&
              (await check(workerSince))
            )
              return;
          } catch {
            /* bounded startup health check */
          }
          await delay(1000);
        }
        throw new Error('SERVICE_HEALTH_FAILED');
      },
      progress: (step) => process.stdout.write(JSON.stringify({ progress: step }) + '\n'),
    });
    return null;
  } finally {
    await unlock();
  }
}
