import { contextBridge, ipcRenderer } from 'electron';
let visible = true;
const visibilityListeners = new Set<(visible: boolean) => void>();
ipcRenderer.on('manager:visibility', (_event, value: unknown) => {
  if (typeof value !== 'boolean') return;
  visible = value;
  for (const listener of visibilityListeners) listener(visible);
});
contextBridge.exposeInMainWorld(
  'metaexam',
  Object.freeze({
    manager: Object.freeze({
      connections: () => ipcRenderer.invoke('manager:connections'),
      database: () => ipcRenderer.invoke('manager:database'),
      checkDatabase: () => ipcRenderer.invoke('manager:database-check'),
      showPassword: () => ipcRenderer.invoke('manager:password-show'),
      copyPassword: () => ipcRenderer.invoke('manager:password-copy'),
      copyAddress: (id: string) => ipcRenderer.invoke('manager:address-copy', id),
      control: (action: string) => ipcRenderer.invoke('manager:control', action),
      onProgress: (listener: (step: string) => void) => {
        const handler = (_event: unknown, step: unknown) => {
          if (typeof step === 'string') listener(step);
        };
        ipcRenderer.on('manager:progress', handler);
        return () => ipcRenderer.removeListener('manager:progress', handler);
      },
    }),
    hideToTray: () => ipcRenderer.invoke('manager:hide'),
    onVisibilityChanged: (listener: (visible: boolean) => void) => {
      visibilityListeners.add(listener);
      listener(visible);
      return () => {
        visibilityListeners.delete(listener);
      };
    },
    status: () => ipcRenderer.invoke('system:status'),
    setupStatus: () => ipcRenderer.invoke('setup:status'),
    createAdministrator: (input: unknown) => ipcRenderer.invoke('setup:create', input),
    openBusiness: () => ipcRenderer.invoke('business:open'),
    copyBusinessAddress: () => ipcRenderer.invoke('business:copy-address'),
    copyMachineCode: () => ipcRenderer.invoke('license:machine'),
    activateMachine: (code: string) => ipcRenderer.invoke('license:activate', code),
    exportLicenseRequest: () => ipcRenderer.invoke('license:request'),
    previewLicenseImport: () => ipcRenderer.invoke('license:preview'),
    confirmLicenseImport: (id: string) => ipcRenderer.invoke('license:confirm', id),
    cancelLicenseImport: (id: string) => ipcRenderer.invoke('license:cancel', id),
    createBackup: () => ipcRenderer.invoke('backup:create'),
    backupState: () => ipcRenderer.invoke('backup:state'),
    confirmBackup: (id: string) => ipcRenderer.invoke('backup:confirm-create', id),
    onBackupProgress: (listener: (step: string) => void) => {
      const handler = (_event: unknown, step: unknown) => {
        if (typeof step === 'string') listener(step);
      };
      ipcRenderer.on('backup:progress', handler);
      return () => ipcRenderer.removeListener('backup:progress', handler);
    },
    previewRestore: () => ipcRenderer.invoke('backup:preview'),
    confirmRestore: (id: string) => ipcRenderer.invoke('backup:confirm', id),
    cancelRestore: (id: string) => ipcRenderer.invoke('backup:cancel', id),
    recoverRestore: () => ipcRenderer.invoke('backup:recover'),
    checkDiagnostics: () => ipcRenderer.invoke('diagnostics:check'),
    exportDiagnostics: () => ipcRenderer.invoke('diagnostics:export'),
  }),
);
