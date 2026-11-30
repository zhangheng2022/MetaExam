export type ServiceAction = 'start' | 'stop' | 'restart';
export type ServiceName = 'MetaExam.Postgres' | 'MetaExam.Api' | 'MetaExam.Worker';
export interface ManagerService {
  name: ServiceName;
  state: 'running' | 'unready' | 'stopped' | 'pending' | 'missing' | 'unknown';
}
export interface ManagerConnections {
  addresses: { id: string; label: string; url: string }[];
  services: ManagerService[];
  supported: boolean;
}
export interface DatabaseConnectionSummary {
  host: string;
  port: number;
  database: string;
  user: string;
}
export interface ManagerBridge {
  connections(): Promise<ManagerConnections>;
  database(): Promise<DatabaseConnectionSummary>;
  checkDatabase(): Promise<void>;
  showPassword(): Promise<string>;
  copyPassword(): Promise<void>;
  copyAddress(id: string): Promise<void>;
  control(action: ServiceAction): Promise<{ cancelled: boolean }>;
  onProgress(listener: (step: string) => void): () => void;
}
