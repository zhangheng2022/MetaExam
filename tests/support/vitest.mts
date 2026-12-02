import { onTestFinished } from 'vitest';
import { withResources as run } from './resources.mts';

export function withResources<T>(body: () => Promise<T>) {
  return run(body, (scope) => onTestFinished(() => scope.close()));
}
