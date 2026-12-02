import { createApp } from '../../apps/api/dist/app.js';
import { acquireResource } from './resources.mts';

export async function createTestApp(...args: Parameters<typeof createApp>) {
  return acquireResource(
    async () => {
      const app = await createApp(...args);
      const close = app.close.bind(app);
      let closing: ReturnType<typeof close> | undefined;
      app.close = () => (closing ??= close());
      return app;
    },
    (app) => app.close(),
  );
}
