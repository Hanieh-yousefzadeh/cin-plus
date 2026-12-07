import { disconnectDatabase, getDatabase } from './database.js';
import { mediaStorageFromEnvironment } from './media/storage.js';
import { runWorker } from './media/worker.js';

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
