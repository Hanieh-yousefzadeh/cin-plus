import { disconnectDatabase, getDatabase } from './database.ts';
import { paymentGatewayFromEnvironment } from './subscription-payments/gateway.ts';
import { runPaymentWorker } from './subscription-payments/worker.ts';
import { onShutdownRequested } from './shutdown.ts';

const shutdown = new AbortController();
onShutdownRequested(() => shutdown.abort());

try {
  const poll = process.env.PAYMENT_WORKER_POLL_MS ?? '1000';
  const pollMs = Number(poll);
  if (!/^\d+$/.test(poll) || !Number.isInteger(pollMs) || pollMs < 100 || pollMs > 60_000) {
    throw new Error('Invalid payment worker poll interval.');
  }
  const gateway = paymentGatewayFromEnvironment(process.env, () => database);
  const database = getDatabase();
  await runPaymentWorker(database, gateway, shutdown.signal, pollMs);
} catch {
  console.error('CIN+ payment worker could not start or stopped unexpectedly.');
  process.exitCode = 1;
} finally {
  if (process.connected) process.disconnect?.();
  await disconnectDatabase();
}
