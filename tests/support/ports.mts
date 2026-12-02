import { createServer, type Server } from 'node:net';

export function serverPort(server: Pick<Server, 'address'>): number {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('TEST_SERVER_NOT_LISTENING');
  return address.port;
}

export async function availablePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = serverPort(server);
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}
