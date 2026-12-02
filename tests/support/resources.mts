import { AsyncLocalStorage } from 'node:async_hooks';

type Cleanup = () => void | Promise<void>;
const current = new AsyncLocalStorage<ResourceScope>();

export class ResourceScope {
  private cleanups: Cleanup[] = [];
  private closed = false;
  private closing: Promise<void> | undefined;

  defer(cleanup: Cleanup) {
    if (this.closed) throw new Error('TEST_RESOURCE_SCOPE_CLOSED');
    this.cleanups.push(cleanup);
  }

  close(): Promise<void> {
    this.closed = true;
    return (this.closing ??= this.dispose());
  }

  private async dispose() {
    const errors: unknown[] = [];
    for (const cleanup of this.cleanups.reverse()) {
      try {
        await cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    this.cleanups = [];
    if (errors.length) throw new AggregateError(errors, 'TEST_RESOURCE_CLEANUP_FAILED');
  }
}

export function registerCleanup(cleanup: Cleanup) {
  current.getStore()?.defer(cleanup);
}

export function acquireResource<T>(
  create: () => Promise<T>,
  close: (resource: T) => Promise<void>,
): Promise<T> {
  const state: { pending?: Promise<T> } = {};
  registerCleanup(async () => {
    if (!state.pending) return;
    const settled = await state.pending.then(
      (value) => ({ value }),
      () => undefined,
    );
    if (settled) await close(settled.value);
  });
  state.pending = create();
  return state.pending;
}

export async function withResources<T>(
  run: () => Promise<T>,
  observe?: (scope: ResourceScope) => void,
): Promise<T> {
  const scope = new ResourceScope();
  observe?.(scope);
  return current.run(scope, async () => {
    let result: T;
    try {
      result = await run();
    } catch (error) {
      try {
        await scope.close();
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'TEST_AND_CLEANUP_FAILED', {
          cause: cleanupError,
        });
      }
      throw error;
    }
    await scope.close();
    return result;
  });
}
