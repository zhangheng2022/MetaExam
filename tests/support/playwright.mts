import { test as base } from '@playwright/test';
import { withResources as run, type ResourceScope } from './resources.mts';

const scopes = new Map<string, ResourceScope>();
export const test = base.extend<{ resourceScope: void }>({
  resourceScope: [
    // Playwright requires an object pattern even for a fixture with no dependencies.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use, info) => {
      try {
        await use();
      } finally {
        const scope = scopes.get(info.testId);
        scopes.delete(info.testId);
        await scope?.close();
      }
    },
    { auto: true, timeout: 60_000 },
  ],
});

export function withResources<T>(body: () => Promise<T>) {
  return run(body, (scope) => scopes.set(test.info().testId, scope));
}
