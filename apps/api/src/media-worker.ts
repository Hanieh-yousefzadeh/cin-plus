import { disconnectDatabase, getDatabase } from './database.ts';
import { mediaStorageFromEnvironment } from './media/storage.ts';
import { runWorker } from './media/worker.ts';

const shutdown = new AbortController();
process.once('SIGINT', () => shutdown.abort());
process.once('SIGTERM', () => shutdown.abort());

try {
  const storage = mediaStorageFromEnvironment();
  if (!storage) throw new Error('Media private storage is required.');
  await runWorker(getDatabase(), storage, shutdown.signal);
} catch {
  console.error('CIN+ media worker could not start or stopped unexpectedly.');
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
