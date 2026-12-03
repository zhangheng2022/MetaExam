import { contextBridge, ipcRenderer } from 'electron';
import type { PermanentIssuerBridge } from '@metaexam/contracts';
const bridge: PermanentIssuerBridge = {
  sign: (machine) => ipcRenderer.invoke('issuer:sign', machine),
  copy: (code) => ipcRenderer.invoke('issuer:copy', code),
};
contextBridge.exposeInMainWorld('issuer', bridge);
