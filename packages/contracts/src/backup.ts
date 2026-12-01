export interface BackupInfo {
  id: string;
  createdAt: string;
  schemaVersion: number;
  fileCount: number;
  bytes: number;
}
export type BackupStep =
  | 'preflight'
  | 'stop-worker'
  | 'stop-api'
  | 'backup'
  | 'restore'
  | 'start-api'
  | 'start-worker'
  | 'health'
  | 'complete';
export interface BackupPreflight {
  previewId: string;
}
export type BackupResult<T> =
  | { status: 'success'; value: T }
  | { status: 'cancelled' }
  | { status: 'error'; code: string };
export interface BackupBridge {
  backupState(): Promise<BackupResult<{ pending: boolean }>>;
  createBackup(): Promise<BackupResult<BackupPreflight>>;
  confirmBackup(id: string): Promise<BackupResult<BackupInfo>>;
  previewRestore(): Promise<BackupResult<BackupInfo & { previewId: string }>>;
  confirmRestore(id: string): Promise<BackupResult<{ restored: true }>>;
  cancelRestore(id: string): Promise<void>;
  recoverRestore(): Promise<
    BackupResult<{ recovered: boolean; interrupted?: boolean; legacy?: boolean }>
  >;
  onBackupProgress(listener: (step: BackupStep) => void): () => void;
}
