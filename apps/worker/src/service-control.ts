import type { ServiceAction, ServiceName } from '@metaexam/contracts';

export const serviceNames: ServiceName[] = ['MetaExam.Postgres', 'MetaExam.Api', 'MetaExam.Worker'];
export interface ServicePlatform {
  validate(): Promise<void>;
  change(name: ServiceName, action: 'start' | 'stop'): Promise<void>;
  databaseReady(): Promise<void>;
  healthy(): Promise<void>;
  progress(step: string): void;
}
export async function controlServices(action: ServiceAction, platform: ServicePlatform) {
  await platform.validate();
  if (action !== 'start') {
    for (const name of [...serviceNames].reverse()) {
      platform.progress('stop:' + name);
      await platform.change(name, 'stop');
    }
  }
  if (action !== 'stop') {
    for (const name of serviceNames) {
      platform.progress('start:' + name);
      await platform.change(name, 'start');
      if (name === 'MetaExam.Postgres') await platform.databaseReady();
    }
    platform.progress('health');
    await platform.healthy();
  }
  platform.progress('complete');
}
