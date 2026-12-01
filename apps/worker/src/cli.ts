import { readFileSync, writeFileSync } from 'node:fs';
import {
  createDatabase,
  migrate,
  ensureInstance,
  licenseRequest,
  checkLicenseFile,
  importLicense,
  licenseStatus,
  loadConfig,
  issueBootstrapFile,
  requireAdministrator,
  loadMaintenanceConfig,
  grantRuntimeAccess,
  BootstrapRepository,
} from '@metaexam/db';
import { LicenseError } from '@metaexam/domain';
import { readLicenseMaintenanceInput, runLicenseMaintenance } from './license-maintenance';
import { backupErrorCodes, runBackupMaintenance } from './backup-maintenance';
import { runManagerMaintenance } from './manager-maintenance';
async function main() {
  const [command, file] = process.argv.slice(2);
  if (command === 'manager-desktop') {
    try {
      let raw = '';
      for await (const chunk of process.stdin) {
        raw += String(chunk);
        if (raw.length > 512) throw new Error('INVALID_REQUEST');
      }
      const input = JSON.parse(raw) as { operation?: unknown };
      if (
        !input ||
        Object.keys(input).join(',') !== 'operation' ||
        typeof input.operation !== 'string'
      )
        throw new Error('INVALID_REQUEST');
      console.log(JSON.stringify({ result: await runManagerMaintenance(input.operation) }));
    } catch (error) {
      const safe = [
        'ADMINISTRATOR_REQUIRED',
        'INVALID_REQUEST',
        'INVALID_CONFIGURATION',
        'SERVICES_UNSUPPORTED',
        'SERVICE_OWNERSHIP',
        'SERVICE_HEALTH_FAILED',
        'DATABASE_UNAVAILABLE',
        'MAINTENANCE_REQUIRED',
        'REPAIR_ALREADY_RUNNING',
        'REPAIR_LOCK_INVALID',
      ];
      console.error(
        error instanceof Error && safe.includes(error.message)
          ? error.message
          : 'MANAGER_OPERATION_FAILED',
      );
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'backup-desktop' || command === 'backup-workflow-desktop') {
    try {
      const result = await runBackupMaintenance(command === 'backup-workflow-desktop');
      console.log(JSON.stringify(command === 'backup-workflow-desktop' ? { result } : result));
    } catch (error) {
      console.error(
        error instanceof Error && backupErrorCodes.includes(error.message)
          ? error.message
          : 'BACKUP_FAILED',
      );
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'license-desktop') {
    try {
      requireAdministrator();
      const input = await readLicenseMaintenanceInput();
      const db = createDatabase(loadConfig());
      try {
        console.log(JSON.stringify(await runLicenseMaintenance(db, input)));
      } finally {
        await db.pool.end();
      }
    } catch (error) {
      const safe = [
        'ADMINISTRATOR_REQUIRED',
        'BAD_FORMAT',
        'LICENSE_CHANGED',
        'IMPORT_RESULT_UNKNOWN',
      ];
      console.error(
        error instanceof LicenseError
          ? error.code
          : error instanceof Error && safe.includes(error.message)
            ? error.message
            : 'MAINTENANCE_FAILED',
      );
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'stop-api') {
    const c = loadConfig();
    const response = await fetch('http://127.0.0.1:' + c.api.port + '/api/v1/maintenance/stop', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + c.api.managementToken },
    });
    if (!response.ok) throw new Error('STOP_FAILED');
    return;
  }
  if (command && ['migrate-installed', 'setup-token', 'setup-token-if-needed'].includes(command))
    requireAdministrator();
  const db = createDatabase(
    command === 'migrate-installed' ? loadMaintenanceConfig() : loadConfig(),
  );
  try {
    switch (command) {
      case 'setup-token-if-needed':
        if (await new BootstrapRepository(db).initialized()) {
          console.log('ALREADY_INITIALIZED');
        } else {
          await issueBootstrapFile(db);
          console.log('SETUP_TOKEN_READY');
        }
        break;
      case 'setup-token':
        await issueBootstrapFile(db);
        console.log('SETUP_TOKEN_READY');
        break;
      case 'migrate-installed':
        await migrate(db);
        await grantRuntimeAccess(db.pool);
        console.log('INSTALLED_SCHEMA_READY');
        break;
      case 'migrate':
        await migrate(db);
        await ensureInstance(db);
        console.log('SCHEMA_READY');
        break;
      case 'license-request': {
        if (!file) throw new Error('OUTPUT_PATH_REQUIRED');
        const request = await licenseRequest(db);
        writeFileSync(file, JSON.stringify(request, null, 2), { flag: 'wx' });
        console.log('REQUEST_EXPORTED');
        break;
      }
      case 'license-verify':
      case 'license-import': {
        if (!file) throw new Error('FILE_REQUIRED');
        const raw = readFileSync(file, 'utf8');
        const v =
          command === 'license-import'
            ? await importLicense(db, raw)
            : await checkLicenseFile(db, raw);
        console.log(JSON.stringify({ status: 'valid', sequence: v.payload.sequence }));
        break;
      }
      case 'license-status':
        console.log(JSON.stringify(await licenseStatus(db)));
        break;
      default:
        throw new Error('UNKNOWN_COMMAND');
    }
  } finally {
    await db.pool.end();
  }
}
main().catch((error) => {
  console.error(
    error instanceof LicenseError
      ? error.code
      : error instanceof Error
        ? error.message
        : 'OPERATION_FAILED',
  );
  process.exitCode = 1;
});
