import { once } from 'node:events';
import { createServer, type RequestListener } from 'node:http';
import { readAdminAuthConfig } from './admin-auth/config.ts';
import { createApp } from './app.ts';
import { paymentGatewayFromEnvironment } from './subscription-payments/gateway.ts';
import { readAuthConfig } from './auth-config.ts';
import { mediaStorageFromEnvironment } from './media/storage.ts';
import { registrationDeliveryFromEnvironment } from './registration/sms.ts';
import { recoveryDeliveryFromEnvironment } from './password-recovery/delivery.ts';
import { createShutdown, onShutdownRequested } from './shutdown.ts';

export async function startHttpServer(
  host: string, port: number, handler: RequestListener, disconnect: () => Promise<void>,
) {
  let draining = false;
  const server = createServer((request, response) => {
    if (draining) {
      response.writeHead(503, { Connection: 'close', 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: 'Service temporarily unavailable.' }));
      return;
    }
    handler(request, response);
  });

  server.listen(port, host);
  await once(server, 'listening');

  const close = createShutdown(server, disconnect);
  function shutdown(): Promise<void> {
    draining = true;
    return close();
  }
  return { server, shutdown };
}

export async function startServer(host: string, port: number, databaseUrl?: string) {
  readAdminAuthConfig();
  readAuthConfig('USER');
  const gateway = paymentGatewayFromEnvironment(process.env, () => database);
  const registrationDelivery = registrationDeliveryFromEnvironment(process.env, host);
  const recoveryDelivery = recoveryDeliveryFromEnvironment(process.env, host);
  const { getDatabase, disconnectDatabase } = await import('./database.ts');
  const database = getDatabase(databaseUrl);
  try {
    const storage = mediaStorageFromEnvironment();
    const handler = createApp(registrationDelivery, recoveryDelivery, undefined, storage, undefined, gateway);
    const http = await startHttpServer(host, port, handler, disconnectDatabase);
    return { ...http, database };
  } catch (error) {
    await disconnectDatabase();
    throw error;
  }
}

export function installShutdownHandlers(shutdown: () => Promise<void>): void {
  let stopping = false;
  async function stop(): Promise<void> {
    if (stopping) return;
    stopping = true;
    try {
      await shutdown();
    } catch {
      console.error('CIN+ API could not shut down cleanly.');
      process.exit(1);
    } finally {
      if (process.connected) process.disconnect?.();
    }
  }
  onShutdownRequested(stop);
}
