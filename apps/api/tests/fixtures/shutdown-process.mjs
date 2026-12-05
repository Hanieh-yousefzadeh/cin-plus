import { installShutdownHandlers, startHttpServer } from '../../dist/server.js';

const release = Promise.withResolvers();
const fail = process.argv.includes('--fail-disconnect');
process.on('message', (message) => {
  if (message === 'release') release.resolve();
});

const { server, shutdown } = await startHttpServer('127.0.0.1', 0, async (request, response) => {
  if (request.url !== '/first') {
    process.send({ event: 'unexpected-handler' });
    response.end('unexpected');
    return;
  }
  process.send({ event: 'accepted' });
  response.once('finish', () => process.send({ event: 'finished' }));
  await release.promise;
  response.end('first completed');
}, async () => {
  process.send({ event: 'disconnect' });
  process.disconnect();
  if (fail) throw new Error('private cleanup details');
});

server.on('request', (request, response) => {
  if (request.url === '/second') process.send({ event: 'second', status: response.statusCode });
});
installShutdownHandlers(() => {
  const pending = shutdown();
  process.send({ event: 'draining' });
  return pending;
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => process.send({ event: signal }));
}
process.send({ event: 'ready', port: server.address().port });
