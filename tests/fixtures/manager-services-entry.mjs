// Ordinary-process adapters only; never shipped in the customer package.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const module = require('../../apps/desktop/dist/manager-maintenance.js');
const { ManagerOperations } = require('../../apps/desktop/dist/manager-operations.js');
globalThis.serviceFixture = {
  elevated: false,
  confirmed: false,
  calls: [],
  clipboard: '',
  stopped: true,
};
module.createManagerOperations = (window) => {
  const f = globalThis.serviceFixture;
  return new ManagerOperations({
    supported: true,
    addresses: () => {
      if (f.failConnections) throw new Error('TEST_CONNECTIONS_FAILED');
      return [
        { id: 'local', label: '本机访问', url: 'http://127.0.0.1:3000/login' },
        { id: 'ethernet', label: '以太网', url: 'http://192.0.2.10:3000/login' },
        { id: 'wifi', label: '无线网', url: 'http://192.0.2.20:3000/login' },
      ];
    },
    run: async (operation, progress) => {
      f.calls.push(operation);
      if (operation === 'status') {
        const snapshot = ['MetaExam.Postgres', 'MetaExam.Api', 'MetaExam.Worker'].map((name) => ({
          name,
          state: f.stopped ? 'stopped' : 'running',
        }));
        if (f.holdStatus) {
          f.holdStatus = false;
          await new Promise((resolve) => {
            f.releaseStatus = resolve;
            f.statusStarted();
          });
        }
        return snapshot;
      }
      if (!f.elevated) throw new Error('ADMINISTRATOR_REQUIRED');
      if (operation === 'database')
        return { host: '127.0.0.1', port: 55432, database: 'fixture', user: 'metaexam_app' };
      if (operation === 'password') {
        if (f.holdPassword) {
          f.holdPassword = false;
          await new Promise((resolve) => {
            f.releasePassword = resolve;
          });
        }
        return 'temporary-ui-password';
      }
      if (['start', 'restart', 'stop'].includes(operation)) {
        progress('start:MetaExam.Postgres');
        if (f.holdControl)
          await new Promise((resolve) => {
            f.releaseControl = resolve;
          });
        f.stopped = operation === 'stop';
      }
    },
    confirm: async () => f.confirmed,
    progress: (step) => window.webContents.send('manager:progress', step),
    readClipboard: () => f.clipboard,
    writeClipboard: (value) => {
      f.clipboard = value;
      writeFileSync(path.join(path.dirname(process.env.METAEXAM_CONFIG), 'clipboard.txt'), value);
    },
  });
};
await import('./manager-entry.mjs');
