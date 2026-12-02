import type {
  DatabaseConnectionSummary,
  ManagerConnections,
  ManagerService,
  ServiceAction,
} from '@metaexam/contracts';
import { createHmac, randomBytes, scrypt } from 'node:crypto';

async function clipboardProof(value: string, key: Buffer): Promise<string> {
  const derived = await new Promise<Buffer>((resolve, reject) => {
    scrypt(value, key, 32, (error, bytes) => (error ? reject(error) : resolve(bytes)));
  });
  try {
    return createHmac('sha256', key).update(derived).digest('hex');
  } finally {
    derived.fill(0);
  }
}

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
  private clipboardState?: { key: Buffer; digest: string };
  private clipboardQueue?: Promise<unknown>;
  get needsClipboardCleanup(): boolean {
    return !!(this.clipboardState || this.clipboardQueue);
  }
  private clipboardOperation<T>(action: () => Promise<T>): Promise<T> {
    const result = (this.clipboardQueue ?? Promise.resolve()).then(action);
    const settled = result.catch(() => {});
    this.clipboardQueue = settled;
    void settled.then(() => {
      if (this.clipboardQueue === settled) this.clipboardQueue = undefined;
    });
    return result;
  }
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
    return this.clipboardOperation(async () => {
      const value = await this.showPassword();
      const key = randomBytes(32);
      let digest: string;
      try {
        digest = await clipboardProof(value, key);
        await this.dependencies.writeClipboard(value);
      } catch (error) {
        key.fill(0);
        throw error;
      }
      this.clipboardState?.key.fill(0);
      const state = { key, digest };
      this.clipboardState = state;
      clearTimeout(this.clipboardTimer);
      this.clipboardTimer = setTimeout(() => {
        void this.clipboardOperation(async () => {
          if (this.clipboardState === state) await this.clearCurrentClipboard();
        }).catch(() => {});
      }, 60000);
    });
  }
  async clearClipboard() {
    return this.clipboardOperation(() => this.clearCurrentClipboard());
  }
  private async clearCurrentClipboard() {
    clearTimeout(this.clipboardTimer);
    const state = this.clipboardState;
    this.clipboardState = undefined;
    if (!state) return;
    try {
      const value = await this.dependencies.readClipboard();
      if (
        (await clipboardProof(value, state.key)) === state.digest &&
        (await this.dependencies.readClipboard()) === value
      )
        await this.dependencies.writeClipboard('');
    } finally {
      state.key.fill(0);
    }
  }
  async copyAddress(id: unknown) {
    const address = this.dependencies.addresses().find((item) => item.id === id);
    if (!address) throw new Error('INVALID_REQUEST');
    await this.clipboardOperation(async () => {
      await this.dependencies.writeClipboard(address.url);
      clearTimeout(this.clipboardTimer);
      this.clipboardState?.key.fill(0);
      this.clipboardState = undefined;
    });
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
