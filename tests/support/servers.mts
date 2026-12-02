import { createServer as nativeCreateServer, type Server } from 'node:http';
import { registerCleanup } from './resources.mts';

export const createServer: typeof nativeCreateServer = ((
  ...args: Parameters<typeof nativeCreateServer>
) => {
  const state: { server?: Server } = {};
  registerCleanup(async () => {
    const server = state.server;
    if (!server?.listening) return;
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });
  state.server = nativeCreateServer(...args);
  return state.server;
}) as typeof nativeCreateServer;
