import { writeFileSync } from 'node:fs';
import { acquireResource, registerCleanup } from '../resources.mts';

export async function probeCase() {
  const marker = process.env.METAEXAM_PROBE_MARKER!;
  switch (process.env.METAEXAM_PROBE_CASE) {
    case 'timeout':
      registerCleanup(() => {
        writeFileSync(marker, 'cleaned');
      });
      await new Promise(() => {});
      break;
    case 'late':
      await acquireResource(
        () => new Promise((resolve) => setTimeout(() => resolve('ready'), 400)),
        async () => {
          writeFileSync(marker, 'cleaned');
        },
      );
      break;
    case 'unhandled':
      queueMicrotask(() => {
        throw new Error('synthetic unhandled');
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      break;
    case 'cleanup':
      registerCleanup(() => {
        throw new Error('synthetic cleanup');
      });
      break;
    default:
      throw new Error('INVALID_PROBE_CASE');
  }
}
