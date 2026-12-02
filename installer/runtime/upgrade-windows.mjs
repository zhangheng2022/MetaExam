import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout } from 'node:timers/promises';
import net from 'node:net';
import { ordinary, hashFile } from './release.mjs';
import { interruptedUpgradeBackup } from './installation-record.mjs';
import { refreshServiceConfiguration } from './service-config.mjs';
import { closeInstalledManager } from './manager-shutdown.mjs';
import { restartDatabase } from './restart-database.mjs';
import { bindInstallationLocation } from './installation-location.mjs';
import { waitForHealthy } from './install-health.mjs';
import { migrateHttpNetwork, windowsHttpNetwork, backupConfiguration } from './http-network.mjs';

export function run(exe, args, options = {}, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      exe,
      args,
      {
        windowsHide: true,
        timeout: 120000,
        maxBuffer: 4 * 1024 * 1024,
        encoding: 'utf8',
        ...options,
      },
      (error, stdout, stderr) => {
        if (error) {
          const code = stderr.trim();
          reject(
            Object.assign(new Error(/^[A-Z_]+$/.test(code) ? code : 'UPGRADE_COMMAND_FAILED'), {
              status: error.code,
            }),
          );
        } else resolve(stdout);
      },
    );
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}
const powershell = path.join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32/WindowsPowerShell/v1.0/powershell.exe',
);
const ps = (script, input) =>
  run(
    powershell,
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '[Console]::InputEncoding=[Text.UTF8Encoding]::new($false); [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); ' +
        script,
    ],
    {},
    input,
  );
export async function baselineBackupCli(app, programWork) {
  const previous = path.join(programWork, 'previous/server');
  const entry = path.join(existsSync(previous) ? previous : path.join(app, 'server'), 'cli.cjs');
  await ordinary(entry);
  return entry;
}
export async function previewBaselineBackup({ app, data, work, id, programWork }, cli) {
  // The engine verifies the whole candidate immediately before this call. The
  // old CLI loads its lock helper and PostgreSQL tools relative to this root,
  // even while live maintenance is between its two component renames.
  await cli(
    await baselineBackupCli(app, programWork),
    {
      operation: 'preview',
      directory: path.join(work, 'backups', 'MetaExam-' + id + '.mbackup'),
    },
    await backupConfiguration(data, work),
    path.join(work, 'candidate'),
  );
}
export async function windowsPlatform({ app, data, source }) {
  const require = createRequire(path.join(source, 'server/db.cjs'));
  const dbModule = require('./db.cjs');
  dbModule.requireAdministrator();
  const release = JSON.parse(await readFile(path.join(source, 'release.json'), 'utf8'));
  if (
    dbModule.APP_VERSION !== release.version ||
    dbModule.SCHEMA_VERSION !== release.schemaVersion ||
    JSON.stringify(dbModule.MIGRATIONS.map(({ version, checksum }) => ({ version, checksum }))) !==
      JSON.stringify(release.migrations)
  )
    throw new Error('UPGRADE_RELEASE_MISMATCH');
  process.env.METAEXAM_CONFIG = path.join(data, 'config.json');
  const runtime = dbModule.loadInstallationConfig();
  const network = windowsHttpNetwork(app, ps);
  if (
    path.resolve(runtime.home).toLowerCase() !== path.join(data, 'runtime').toLowerCase() ||
    runtime.database.user !== 'metaexam_app' ||
    path.resolve(runtime.trustFile).toLowerCase() !==
      path.join(app, 'public-keys.json').toLowerCase()
  )
    throw new Error('UPGRADE_CONFIGURATION');
  const config = dbModule.loadMaintenanceConfig();
  let database = new dbModule.UpgradeDatabase(config, runtime.database.user);
  const env = {
    ...process.env,
    METAEXAM_CONFIG: path.join(data, 'config.json'),
    METAEXAM_INSTALL_ROOT: app,
  };
  const cli = async (entry, input, configuration = env.METAEXAM_CONFIG, installRoot = app) =>
    JSON.parse(
      await run(
        path.join(app, 'runtime/node.exe'),
        [entry, 'backup-desktop'],
        {
          env: {
            ...env,
            METAEXAM_INSTALL_ROOT: installRoot,
            METAEXAM_CONFIG: configuration,
            METAEXAM_PARENT_LOCK_TOKEN: JSON.parse(
              await readFile(path.join(data, 'install-repair.lock'), 'utf8'),
            ).token,
          },
          timeout: 35 * 60 * 1000,
        },
        JSON.stringify(input),
      ),
    );
  const services = async () =>
    JSON.parse(
      await ps(
        "@('MetaExam.Api','MetaExam.Worker','MetaExam.Postgres') | ForEach-Object { Get-CimInstance Win32_Service -Filter (\"Name='\"+$_+\"'\") -ErrorAction Stop | Select-Object Name,State,PathName,StartName } | ConvertTo-Json -Compress",
      ),
    );
  const startPostgres = async () => {
    await run('sc.exe', ['config', 'MetaExam.Postgres', 'start=', 'auto']);
    await run('sc.exe', [
      'failure',
      'MetaExam.Postgres',
      'reset=',
      '86400',
      'actions=',
      'restart/5000/restart/15000/restart/60000',
    ]);
    await ps(
      "$ErrorActionPreference='Stop'; $s=Get-Service MetaExam.Postgres; if($s.Status -ne 'Running') { Start-Service MetaExam.Postgres }; $s.WaitForStatus('Running',[TimeSpan]::FromSeconds(60))",
    );
    const { Pool } = require('pg');
    const pool = new Pool({
      ...config.database,
      connectionTimeoutMillis: 2000,
      query_timeout: 2000,
    });
    try {
      for (let attempt = 0; attempt < 60; attempt++) {
        try {
          await pool.query('SELECT 1');
          return;
        } catch {
          /* bounded startup */
        }
        await setTimeout(1000);
      }
      throw new Error('UPGRADE_DATABASE_START_FAILED');
    } finally {
      await pool.end();
    }
  };
  return {
    get database() {
      return database;
    },
    authorize: async () => dbModule.requireAdministrator(),
    validateServices: async () => {
      const list = await services();
      if (!Array.isArray(list) || list.length !== 3) throw new Error('UPGRADE_SERVICE_OWNERSHIP');
      for (const s of list) {
        if (
          !['MetaExam.Api', 'MetaExam.Worker', 'MetaExam.Postgres'].includes(s.Name) ||
          s.PathName.replace(/^"|"$/g, '').toLowerCase() !==
            path.join(app, 'services', s.Name + '.exe').toLowerCase() ||
          s.StartName.toLowerCase() !== ('NT SERVICE\\' + s.Name).toLowerCase()
        )
          throw new Error('UPGRADE_SERVICE_OWNERSHIP');
        if (
          (await hashFile(path.join(app, 'services', s.Name + '.exe'))) !==
          (await hashFile(path.join(source, 'vendor/WinSW.NET462.exe')))
        )
          throw new Error('UPGRADE_RUNTIME_INCOMPATIBLE');
      }
      if (list.find((s) => s.Name === 'MetaExam.Postgres').State !== 'Running') {
        const pendingFile = path.join(data, 'upgrade-pending.json');
        await ordinary(pendingFile);
        const pending = JSON.parse(await readFile(pendingFile, 'utf8'));
        if (
          pending.phase !== 'starting' ||
          pending.buildId !== release.buildId ||
          pending.app !== app ||
          pending.data !== data
        )
          throw new Error('UPGRADE_DATABASE_STOPPED');
        await refreshServiceConfiguration(app, data);
        await startPostgres();
      }
      await closeInstalledManager(app, run);
    },
    bindLocation: async () => bindInstallationLocation(app, data),
    baseline: async () => {
      const old = createRequire(path.join(app, 'server/db.cjs'))('./db.cjs');
      return {
        version: old.APP_VERSION,
        backup: typeof old.BackupService === 'function',
        migrations: old.MIGRATIONS.map(({ version, checksum }) => ({ version, checksum })),
      };
    },
    payloadSize: async (root) => {
      const r = JSON.parse(await readFile(path.join(root, 'release.json'), 'utf8'));
      let total = 0;
      for (const file of Object.keys(r.files)) total += (await stat(path.join(root, file))).size;
      return total;
    },
    secure: async (directory) => {
      await ordinary(directory);
      await ps(
        "$p=[Console]::In.ReadToEnd(); $acl=[Security.AccessControl.DirectorySecurity]::new(); $acl.SetAccessRuleProtection($true,$false); foreach($sid in @('S-1-5-18','S-1-5-32-544')) { $rule=[Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid),'FullControl','ContainerInherit,ObjectInherit','None','Allow'); $acl.AddAccessRule($rule) }; Set-Acl -LiteralPath $p -AclObject $acl -ErrorAction Stop",
        directory,
      );
    },
    programAccess: async (directory) => {
      await ordinary(directory);
      await run('icacls.exe', [
        path.join(data, 'installation.json'),
        '/grant',
        'NT SERVICE\\MetaExam.Postgres:R',
      ]);
      await run('icacls.exe', [
        directory,
        '/grant',
        ...['Api', 'Worker', 'Postgres'].map((id) => 'NT SERVICE\\MetaExam.' + id + ':(OI)(CI)RX'),
        '/T',
      ]);
    },
    recordAccess: async (file) =>
      run('icacls.exe', [file, '/grant', 'NT SERVICE\\MetaExam.Postgres:R']),
    pendingAccess: async (file) => {
      await ordinary(file);
      await run('icacls.exe', [
        file,
        '/grant',
        'NT SERVICE\\MetaExam.Api:R',
        'NT SERVICE\\MetaExam.Worker:R',
      ]);
    },
    stop: async () => {
      await database.inspect();
      const api = (await services()).find((s) => s.Name === 'MetaExam.Api');
      const marker = path.join(runtime.home, 'maintenance.json');
      const pending = path.join(data, 'upgrade-pending.json');
      let gated = false;
      if (existsSync(marker) && existsSync(pending)) {
        const m = JSON.parse(await readFile(marker, 'utf8')),
          p = JSON.parse(await readFile(pending, 'utf8'));
        gated = m.format === 2 && m.kind === 'upgrade' && m.id === p.id && p.phase !== 'backup';
      }
      if (api.State === 'Running' && !gated) {
        const response = await fetch(
          (runtime.api.tlsCert ? 'https' : 'http') +
            '://127.0.0.1:' +
            runtime.api.port +
            '/api/v1/maintenance/stop',
          {
            method: 'POST',
            redirect: 'error',
            headers: { authorization: 'Bearer ' + runtime.api.managementToken },
            signal: AbortSignal.timeout(15000),
          },
        );
        if (!response.ok) throw new Error('UPGRADE_DRAIN_FAILED');
      }
      // Prevent a queued SCM recovery action from restarting the old binaries
      // between Stop-Service and the program-directory replacement.
      for (const id of ['MetaExam.Api', 'MetaExam.Worker']) {
        await run('sc.exe', ['config', id, 'start=', 'disabled']);
        await run('sc.exe', ['failure', id, 'reset=', '86400', 'actions=', '']);
      }
      await ps(
        "$ErrorActionPreference='Stop'; foreach($id in @('MetaExam.Api','MetaExam.Worker')) { $s=Get-Service -Name $id; if($s.Status -ne 'Stopped') { Stop-Service -Name $id -ErrorAction Stop; $s.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(45)) } }",
      );
      await new Promise((resolve, reject) => {
        const listener = net.createServer();
        listener.once('error', () => reject(new Error('UPGRADE_PORT_IN_USE')));
        listener.listen(runtime.api.port, '127.0.0.1', () => listener.close(resolve));
      });
    },
    backup: async (_app, directory) => {
      const marker = path.join(runtime.home, 'maintenance.json');
      if (existsSync(marker)) {
        const interrupted = JSON.parse(await readFile(marker, 'utf8'));
        if (!interruptedUpgradeBackup(interrupted, runtime.database.database))
          throw new Error('MAINTENANCE_REQUIRED');
        await cli(path.join(app, 'server/cli.cjs'), { operation: 'recover' });
      }
      await mkdir(directory, { recursive: true });
      await ordinary(directory);
      return cli(path.join(app, 'server/cli.cjs'), { operation: 'create', directory });
    },
    validateBackup: async (_app, work, id, programWork) => {
      await previewBaselineBackup({ app, data, work, id, programWork }, cli);
    },
    configureNetwork: async (work) => migrateHttpNetwork({ data, work }, network),
    restartDatabase: async () => {
      await restartDatabase({
        disconnect: async () => {
          await database.close();
          database = new dbModule.UpgradeDatabase(config, runtime.database.user);
        },
        disableRecovery: async () => {
          await run('sc.exe', ['config', 'MetaExam.Postgres', 'start=', 'disabled']);
          await run('sc.exe', ['failure', 'MetaExam.Postgres', 'reset=', '86400', 'actions=', '']);
        },
        stop: async () => {
          const pg = (await services()).find((s) => s.Name === 'MetaExam.Postgres');
          if (pg.State !== 'Stopped')
            await run(
              path.join(app, 'postgres/bin/pg_ctl.exe'),
              ['-D', path.join(data, 'postgres/data'), 'stop', '-m', 'fast', '-w', '-t', '60'],
              { timeout: 70000 },
            );
          await ps(
            "$ErrorActionPreference='Stop'; (Get-Service MetaExam.Postgres).WaitForStatus('Stopped',[TimeSpan]::FromSeconds(60))",
          );
        },
        refresh: async () => refreshServiceConfiguration(app, data),
        start: startPostgres,
        reconnect: async () => {
          await database.lock();
          await database.enter();
          await database.allowRuntime();
        },
      });
    },
    start: async () => {
      for (const id of ['MetaExam.Api', 'MetaExam.Worker']) {
        await run('sc.exe', ['config', id, 'start=', 'auto']);
        await run('sc.exe', [
          'failure',
          id,
          'reset=',
          '86400',
          'actions=',
          'restart/5000/restart/15000/restart/60000',
        ]);
      }
      await ps(
        "$ErrorActionPreference='Stop'; Start-Service MetaExam.Api,MetaExam.Worker; foreach($id in @('MetaExam.Api','MetaExam.Worker')) { (Get-Service $id).WaitForStatus('Running',[TimeSpan]::FromSeconds(45)) }",
      );
    },
    healthy: async (release, since) => {
      const url = 'http://127.0.0.1:' + runtime.api.port;
      await waitForHealthy({
        url,
        release,
        workerReady: () => database.workerReady(since),
        servicesReady: async () =>
          (await services()).filter((s) => s.State === 'Running').length === 3,
      });
    },
  };
}
