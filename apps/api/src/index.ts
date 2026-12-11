import { AuthConfigurationError } from './auth-config.ts';
import { DatabaseConfigurationError } from './database-error.ts';
import { RegistrationSmsConfigurationError } from './registration/sms.ts';
import { PaymentGatewayConfigurationError } from './subscription-payments/gateway.ts';
import { installShutdownHandlers, startServer } from './server.ts';

async function main(): Promise<void> {
  const host = process.env.HOST ?? '127.0.0.1';
  const portText = process.env.PORT ?? '3000';
  const port = Number(portText);
  if (!portText.trim() || !Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('PORT must be an integer between 0 and 65535.');
    process.exitCode = 1;
    return;
  }

  const { server, shutdown } = await startServer(host, port);
  installShutdownHandlers(shutdown);
  const address = server.address();
  console.log(`CIN+ API listening on ${host}:${address && typeof address === 'object' ? address.port : port}`);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof DatabaseConfigurationError || error instanceof AuthConfigurationError
    || error instanceof PaymentGatewayConfigurationError || error instanceof RegistrationSmsConfigurationError
    ? error.message : 'CIN+ API failed to start.');
  process.exitCode = 1;
}
