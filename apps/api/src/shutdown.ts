import type { Server } from 'node:http';

export function onShutdownRequested(stop: () => void): void {
  process.on('SIGINT', stop);
  process.on('SIGBREAK', stop);
  if (process.connected) {
    process.on('message', message => {
      if (message === 'shutdown') stop();
    });
  }
}

async function withDeadline(
  action: Promise<void>,
  timeoutMs: number,
  onTimeout?: () => void,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([action, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        onTimeout?.();
        reject(new Error('Shutdown deadline exceeded.'));
      }, timeoutMs);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

export function createShutdown(
  server: Server,
  disconnect: () => Promise<void>,
  { drainMs = 10_000, disconnectMs = 5_000 } = {},
): () => Promise<void> {
  let shutdown: Promise<void> | undefined;

  async function close(): Promise<void> {
    try {
      const drained = new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
      await withDeadline(drained, drainMs, () => server.closeAllConnections());
    } finally {
      await withDeadline(disconnect(), disconnectMs);
    }
  }

  return () => shutdown ??= close();
}
