import type {
  DatabaseConnectionSummary,
  ManagerConnections,
  ManagerService,
  ServiceAction,
} from '@metaexam/contracts';
import { createHash } from 'node:crypto';

export interface ManagerDependencies {
  supported: boolean;
  addresses(): ManagerConnections['addresses'];
  health?(): Promise<{ database: boolean; api: boolean; worker: boolean }>;
  run<T>(operation: string, progress?: (step: string) => void): Promise<T>;
  confirm(action: ServiceAction): Promise<boolean>;
  progress(step: string): void;
  readClipboard(): string | Promise<string>;
  writeClipboard(value: string): void | Promise<void>;
}
export class ManagerOperations {
  private busy = false;
  private clipboardTimer?: ReturnType<typeof setTimeout>;
  private clipboardDigest?: string;
  constructor(private dependencies: ManagerDependencies) {}
  async connections(): Promise<ManagerConnections> {
    const names = ['MetaExam.Postgres', 'MetaExam.Api', 'MetaExam.Worker'] as const;
    const services = await this.dependencies
      .run<ManagerService[]>('status')
      .catch(() => names.map((name) => ({ name, state: 'unknown' as const })));
    if (this.dependencies.health && services.some((service) => service.state === 'running')) {
      const health = await this.dependencies
        .health()
        .catch(() => ({ database: false, api: false, worker: false }));
      for (const service of services) {
        const ready =
          service.name === 'MetaExam.Api'
            ? health.api
            : service.name === 'MetaExam.Worker'
              ? health.worker
              : health.database;
        if (service.state === 'running' && !ready) service.state = 'unready';
      }
    }
    return {
      services,
      addresses: this.dependencies.addresses(),
      supported: this.dependencies.supported,
    };
  }
  database() {
    return this.dependencies.run<DatabaseConnectionSummary>('database');
  }
  async checkDatabase() {
    await this.dependencies.run('check');
  }
  showPassword() {
    return this.dependencies.run<string>('password');
  }
  async copyPassword() {
    const value = await this.showPassword();
    await this.dependencies.writeClipboard(value);
    this.clipboardDigest = createHash('sha256').update(value).digest('hex');
    clearTimeout(this.clipboardTimer);
    this.clipboardTimer = setTimeout(() => {
      void this.clearClipboard().catch(() => {});
    }, 60000);
  }
  async clearClipboard() {
    clearTimeout(this.clipboardTimer);
    if (
      this.clipboardDigest &&
      createHash('sha256')
        .update(await this.dependencies.readClipboard())
        .digest('hex') === this.clipboardDigest
    )
      await this.dependencies.writeClipboard('');
    this.clipboardDigest = undefined;
  }
  async copyAddress(id: unknown) {
    const address = this.dependencies.addresses().find((item) => item.id === id);
    if (!address) throw new Error('INVALID_REQUEST');
    await this.dependencies.writeClipboard(address.url);
  }
  async control(action: unknown) {
    if (!['start', 'stop', 'restart'].includes(String(action)) || typeof action !== 'string')
      throw new Error('INVALID_REQUEST');
    if (!this.dependencies.supported) throw new Error('SERVICES_UNSUPPORTED');
    if (this.busy) throw new Error('OPERATION_BUSY');
    this.busy = true;
    try {
      // The child repeats authorization immediately before acting.
      await this.database();
      if (action !== 'start' && !(await this.dependencies.confirm(action as ServiceAction)))
        return { cancelled: true };
      await this.dependencies.run(action, (step) => this.dependencies.progress(step));
      return { cancelled: false };
    } finally {
      this.busy = false;
    }
  }
}
