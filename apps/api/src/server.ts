import { once } from 'node:events';
import { createServer } from 'node:http';
import { app } from './app.js';
import { DatabaseConfigurationError, disconnectDatabase, getDatabase } from './database.js';
import { createShutdown } from './shutdown.js';

export async function startServer(host: string, port: number, databaseUrl?: string) {
  const database = getDatabase(databaseUrl);
  const server = createServer(app);
  try {
    server.listen(port, host);
    await once(server, 'listening');
  } catch (error) {
    await disconnectDatabase();
    throw error;
  }
  return { server, database, shutdown: createShutdown(server, disconnectDatabase) };
}

async function main(): Promise<void> {
  const host = process.env.HOST ?? '127.0.0.1';
  const port = Number(process.env.PORT ?? '3000');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('PORT must be an integer between 1 and 65535.');
    process.exitCode = 1;
    return;
  }

  const { shutdown } = await startServer(host, port);
  let stopping = false;
  function stop(): void {
    if (stopping) return;
    stopping = true;
    void shutdown().catch(() => {
      console.error('CIN+ API could not shut down cleanly.');
      process.exit(1);
    });
  }
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  console.log(`CIN+ API listening on ${host}:${port}`);
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof DatabaseConfigurationError ? error.message : 'CIN+ API failed to start.');
    process.exitCode = 1;
  }
}
