import { spawn as nativeSpawn, type ChildProcess } from 'node:child_process';
import { registerCleanup } from './resources.mts';

export async function stopChild(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TEST_CHILD_EXIT_TIMEOUT')), 10_000);
    child.once('close', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill();
  });
}

// Forward Node's overloads unchanged, retaining inferred stdin/stdout types.
export const spawn: typeof nativeSpawn = ((...args: Parameters<typeof nativeSpawn>) => {
  const state: { child?: ChildProcess } = {};
  registerCleanup(async () => {
    if (state.child) await stopChild(state.child);
  });
  state.child = nativeSpawn(...args);
  return state.child;
}) as typeof nativeSpawn;
