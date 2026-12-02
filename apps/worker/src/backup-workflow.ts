import { randomUUID } from 'node:crypto';
import { readFile, open, rename, unlink, stat, link } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { workflowMarker, ordinaryPath } from '@metaexam/db';
import type { BackupStep } from '@metaexam/contracts';

export type BusinessServices = { api: boolean; worker: boolean };
export type BackupSelection =
  | { operation: 'create'; directory: string }
  | { operation: 'restore'; directory: string; id: string };
type Journal = {
  format: 1;
  id: string;
  operation: 'create' | 'restore';
  phase: 'stopping' | 'operation' | 'resuming';
  original: BusinessServices;
  outcome: 'unknown' | 'success' | 'failed';
};
export interface BackupWorkflowPlatform {
  home: string;
  inventory(): Promise<BusinessServices>;
  preflight(selection: BackupSelection): Promise<void>;
  /** Holds the exclusive workflow database lock through validation and durable gate creation. */
  guard<T>(action: () => Promise<T>): Promise<T>;
  change(service: keyof BusinessServices, action: 'start' | 'stop'): Promise<void>;
  health(original: BusinessServices): Promise<void>;
  recover(): Promise<{ recovered: boolean }>;
  progress(step: BackupStep): void;
}
async function exists(file: string) {
  try {
    await stat(file);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}
async function replaceJournal(source: string, destination: string) {
  // A Windows scanner can briefly hold the old marker without FILE_SHARE_DELETE.
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(source, destination);
    } catch (error) {
      if (
        process.platform !== 'win32' ||
        attempt >= 20 ||
        !['EPERM', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')
      )
        throw error;
      await delay(100);
    }
  }
}
export class BackupWorkflow {
  constructor(private readonly platform: BackupWorkflowPlatform) {}
  async status() {
    return {
      pending:
        !!(await this.read()) || (await exists(path.join(this.platform.home, 'maintenance.json'))),
    };
  }
  private get file() {
    return workflowMarker(this.platform.home);
  }
  private async save(journal: Journal, initial = false) {
    const target = this.file + '.' + randomUUID() + '.tmp';
    const handle = await open(target, 'wx');
    try {
      try {
        await handle.writeFile(JSON.stringify(journal));
        await handle.sync();
      } finally {
        await handle.close();
      }
      // link publishes a complete first record without replacing another workflow's gate.
      if (initial) await link(target, this.file);
      else await replaceJournal(target, this.file);
    } finally {
      await unlink(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
  }
  private async read(): Promise<Journal | undefined> {
    if (!(await exists(this.file))) return;
    await ordinaryPath(this.file);
    const j = JSON.parse(await readFile(this.file, 'utf8')) as Journal;
    if (
      j.format !== 1 ||
      !/^[a-f0-9-]{36}$/.test(j.id) ||
      !['create', 'restore'].includes(j.operation) ||
      !['stopping', 'operation', 'resuming'].includes(j.phase) ||
      !['unknown', 'success', 'failed'].includes(j.outcome) ||
      typeof j.original?.api !== 'boolean' ||
      typeof j.original?.worker !== 'boolean'
    )
      throw new Error('MAINTENANCE_REQUIRED');
    return j;
  }
  private async resume(journal: Journal) {
    if (await exists(path.join(this.platform.home, 'maintenance.json')))
      throw new Error('RESTORE_RECOVERY_REQUIRED');
    journal.phase = 'resuming';
    await this.save(journal);
    for (const service of ['api', 'worker'] as const) {
      if (journal.original[service]) {
        this.platform.progress(service === 'api' ? 'start-api' : 'start-worker');
        await this.platform.change(service, 'start');
      }
    }
    this.platform.progress('health');
    await this.platform.health(journal.original);
    await unlink(this.file);
  }
  async run<T>(selection: BackupSelection, action: () => Promise<T>): Promise<T> {
    const { operation } = selection;
    if (await this.read()) throw new Error('MAINTENANCE_REQUIRED');
    this.platform.progress('preflight');
    const original = await this.platform.inventory();
    const journal: Journal = {
      format: 1,
      id: randomUUID(),
      operation,
      phase: 'stopping',
      original,
      outcome: 'unknown',
    };
    await this.platform.guard(async () => {
      await this.platform.preflight(selection);
      await this.save(journal, true);
    });
    let value: T;
    try {
      for (const service of ['worker', 'api'] as const) {
        this.platform.progress(service === 'worker' ? 'stop-worker' : 'stop-api');
        await this.platform.change(service, 'stop');
      }
      journal.phase = 'operation';
      await this.save(journal);
      this.platform.progress(operation === 'create' ? 'backup' : 'restore');
      value = await action();
      journal.outcome = 'success';
      await this.save(journal);
    } catch (error) {
      journal.outcome = 'failed';
      await this.save(journal);
      if (await exists(path.join(this.platform.home, 'maintenance.json')))
        throw new Error('RESTORE_RECOVERY_REQUIRED', { cause: error });
      try {
        await this.resume(journal);
      } catch (resumeError) {
        throw new Error('BACKUP_SERVICE_RECOVERY_REQUIRED', { cause: resumeError });
      }
      throw error;
    }
    try {
      await this.resume(journal);
    } catch (error) {
      throw new Error(
        operation === 'create'
          ? 'BACKUP_COMPLETE_SERVICE_FAILED'
          : 'RESTORE_COMPLETE_SERVICE_FAILED',
        { cause: error },
      );
    }
    this.platform.progress('complete');
    return value;
  }
  async recover() {
    const journal = await this.read();
    if (!journal) return { ...(await this.platform.recover()), legacy: true };
    await this.platform.inventory(); // Revalidate installation ownership and database state.
    if (journal.phase !== 'resuming') {
      for (const service of ['worker', 'api'] as const) await this.platform.change(service, 'stop');
      await this.platform.recover();
    }
    await this.resume(journal);
    this.platform.progress('complete');
    return { recovered: true, interrupted: journal.outcome !== 'success' };
  }
}
