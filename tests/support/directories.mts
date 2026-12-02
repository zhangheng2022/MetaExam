import { existsSync, mkdtempSync as createDirectory, realpathSync, rmSync } from 'node:fs';
import { mkdtemp as createDirectoryAsync } from 'node:fs/promises';
import path from 'node:path';
import { acquireResource, registerCleanup } from './resources.mts';

function removeDirectory(directory: string, parent: string) {
  if (!existsSync(directory)) return;
  if (path.dirname(realpathSync.native(directory)) !== realpathSync.native(parent))
    throw new Error('TEST_TEMP_DIRECTORY_OWNERSHIP_CHANGED');
  rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

export function mkdtempSync(prefix: string) {
  const state: { directory?: string } = {};
  registerCleanup(() => {
    if (state.directory) removeDirectory(state.directory, path.dirname(prefix));
  });
  state.directory = createDirectory(prefix);
  return state.directory;
}

export function mkdtemp(prefix: string) {
  return acquireResource(
    () => createDirectoryAsync(prefix),
    async (directory) => {
      removeDirectory(directory, path.dirname(prefix));
    },
  );
}
