import { disconnectDatabase, getDatabase } from './database.ts';
import { mediaStorageFromEnvironment } from './media/storage.ts';
import { runWorker } from './media/worker.ts';
import { onShutdownRequested } from './shutdown.ts';

const shutdown = new AbortController();
onShutdownRequested(() => shutdown.abort());

try {
  const storage = mediaStorageFromEnvironment();
  if (!storage) throw new Error('Media private storage is required.');
  await runWorker(getDatabase(), storage, shutdown.signal);
} catch {
  console.error('CIN+ media worker could not start or stopped unexpectedly.');
  process.exitCode = 1;
} finally {
  if (process.connected) process.disconnect?.();
  await disconnectDatabase();
}
