import { serverPort } from '../support/ports.mts';
import { createTestApp as createApp } from '../support/app.mts';
import { loadConfig } from '../../packages/db/dist/index.js';
const app = await createApp(loadConfig());
await app.listen(0, '127.0.0.1');
const timer = setInterval(
  () => process.send?.({ rss: process.memoryUsage().rss, cpu: process.cpuUsage() }),
  100,
).unref();
process.send?.({ port: serverPort(app.getHttpServer()) });
process.on('message', async (message) => {
  if (message === 'stop') {
    clearInterval(timer);
    await app.close();
    process.disconnect();
  }
});
