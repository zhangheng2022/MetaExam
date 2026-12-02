import {
  BackupService,
  ordinaryPath,
  loadConfig,
  loadMaintenanceConfig,
  requireAdministrator,
} from '@metaexam/db';
import { mkdir } from 'node:fs/promises';
import { publishNewFile, readOrdinaryFile } from '@metaexam/node-runtime';
import { randomBytes } from 'node:crypto';
import { runWindowsPowerShell } from './windows-powershell';
import path from 'node:path';
import { installationLock } from './installation-lock';
import { BackupWorkflow } from './backup-workflow';
import { backupPlatform } from './backup-platform';

export const backupErrorCodes = [
  'BACKUP_COMPLETE_SERVICE_FAILED',
  'RESTORE_COMPLETE_SERVICE_FAILED',
  'BACKUP_SERVICE_RECOVERY_REQUIRED',
  'SERVICE_OWNERSHIP',
  'SERVICE_STATE_UNKNOWN',
  'SERVICE_HEALTH_FAILED',
  'DATABASE_UNAVAILABLE',
  'ADMINISTRATOR_REQUIRED',
  'BACKUP_INVALID',
  'BACKUP_KEY_INVALID',
  'BACKUP_UNTRUSTED',
  'BACKUP_INCOMPATIBLE',
  'BACKUP_CHANGED',
  'BACKUP_WRONG_INSTANCE',
  'BACKUP_UNSAFE_PATH',
  'BACKUP_ATTACHMENT_MISSING',
  'BACKUP_INITIALIZATION_ROLLBACK',
  'BACKUP_DATABASE_TOOL_FAILED',
  'EXAMS_ACTIVE',
  'SERVICES_RUNNING',
  'MAINTENANCE_REQUIRED',
  'OPERATION_BUSY',
  'REPAIR_ALREADY_RUNNING',
  'REPAIR_LOCK_INVALID',
  'RESTORE_RECOVERY_REQUIRED',
  'BACKUP_SPACE_REQUIRED',
  'BACKUP_WRONG_DEVICE',
];
export async function secureDirectory(directory: string) {
  await ordinaryPath(directory);
  try {
    await runWindowsPowerShell(
      "$p=[Console]::In.ReadToEnd(); $acl=[Security.AccessControl.DirectorySecurity]::new(); $acl.SetAccessRuleProtection($true,$false); foreach($sid in @('S-1-5-18','S-1-5-32-544')) { $rule=[Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid),'FullControl','ContainerInherit,ObjectInherit','None','Allow'); $acl.AddAccessRule($rule) }; [IO.Directory]::SetAccessControl($p,$acl)",
      10000,
      directory,
    );
  } catch {
    throw new Error('BACKUP_ACCESS_DENIED');
  }
}
export async function loadBackupKey(directory: string) {
  const file = path.join(directory, 'key');
  const readKey = () => {
    const key = readOrdinaryFile(file, 32);
    if (key.length !== 32) throw new Error('BACKUP_KEY_INVALID');
    return key;
  };
  try {
    return readKey();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw new Error('BACKUP_KEY_INVALID', { cause: error });
  }
  try {
    await publishNewFile(file, randomBytes(32));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  return readKey();
}

export async function runBackupMaintenance(workflowMode = false) {
  requireAdministrator();
  let raw = '';
  for await (const chunk of process.stdin) {
    raw += String(chunk);
    if (raw.length > 32768) throw new Error('BACKUP_INVALID');
  }
  const input = JSON.parse(raw) as { operation: string; directory?: string; id?: string };
  if (
    !(
      workflowMode
        ? ['status', 'preflight-create', 'create', 'preview', 'restore', 'recover']
        : ['create', 'preview', 'restore', 'recover']
    ).includes(input.operation) ||
    Object.keys(input).some((k) => !['operation', 'directory', 'id'].includes(k)) ||
    (!['recover', 'status'].includes(input.operation) &&
      (typeof input.directory !== 'string' || !path.isAbsolute(input.directory))) ||
    (input.operation === 'restore' &&
      (typeof input.id !== 'string' || !/^[a-f0-9-]{36}$/.test(input.id)))
  )
    throw new Error('BACKUP_INVALID');
  const runtime = loadConfig();
  const config = runtime.database.user === 'metaexam_app' ? loadMaintenanceConfig() : runtime;
  const unlock = await installationLock(config.home);
  try {
    await ordinaryPath(config.home);
    const secrets = path.join(config.home, 'backup-secret');
    await mkdir(secrets, { recursive: true });
    await secureDirectory(secrets);
    const root = process.env.METAEXAM_INSTALL_ROOT;
    const service = new BackupService(config, {
      key: await loadBackupKey(secrets),
      runtimeRole: runtime.database.user,
      secureDirectory,
      bin: root
        ? path.join(root, 'postgres/bin')
        : path.resolve(__dirname, '../../../.tools/pgsql/bin'),
    });
    if (!workflowMode) {
      if (input.operation === 'recover') return await service.recover();
      if (input.operation === 'restore') return await service.restore(input.directory!, input.id!);
      if (input.operation === 'preview') return await service.preview(input.directory!);
      return await service.create(input.directory!);
    }
    const platform = backupPlatform(runtime, service, root),
      workflow = new BackupWorkflow(platform);
    if (input.operation === 'status') return await workflow.status();
    if (input.operation === 'recover') return await workflow.recover();
    if (input.operation === 'restore')
      return await workflow.run(
        { operation: 'restore', directory: input.directory!, id: input.id! },
        () => service.restore(input.directory!, input.id!),
      );
    if (input.operation === 'create')
      return await workflow.run({ operation: 'create', directory: input.directory! }, () =>
        service.create(input.directory!),
      );
    if ((await workflow.status()).pending) throw new Error('MAINTENANCE_REQUIRED');
    await platform.inventory();
    await service.preflight(input.operation === 'preflight-create' ? input.directory : undefined);
    if (input.operation === 'preview') return await service.preview(input.directory!);
    return { ready: true };
  } finally {
    await unlock();
  }
}
