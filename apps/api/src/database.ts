import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createSecureContext } from 'node:tls';
import { PrismaPg } from '@prisma/adapter-pg';
import { DatabaseConfigurationError, DatabaseUnavailableError } from './database-error.js';
import { Prisma, PrismaClient } from './generated/prisma/client.js';

let database: ReturnType<typeof createDatabase> | undefined;
let disconnection: Promise<void> | undefined;

const reservedOptions = new Set([
  'host', 'database', 'dbname', 'user', 'password', 'connectionString', 'connectionTimeoutMillis', 'connect_timeout',
]);
const sslModes = new Set(['disable', 'prefer', 'require', 'verify-ca', 'verify-full', 'no-verify']);

function validateDatabaseUrl(value: string | undefined): string {
  if (!value?.trim()) {
    throw new DatabaseConfigurationError('DATABASE_URL is required.');
  }

  const url = URL.parse(value);
  if (!url || !['postgresql:', 'postgres:'].includes(url.protocol)
      || !url.hostname || url.pathname.length < 2 || url.hash) {
    throw new DatabaseConfigurationError('DATABASE_URL must be a valid PostgreSQL connection URL with a database name.');
  }

  try {
    for (const part of [url.hostname, url.username, url.password, url.pathname, url.search]) {
      if (decodeURIComponent(part).includes('\0')) throw new Error();
    }
  } catch {
    throw new DatabaseConfigurationError('DATABASE_URL contains invalid URL encoding.');
  }

  const seen = new Set<string>();
  for (const key of url.searchParams.keys()) {
    if (seen.has(key) || reservedOptions.has(key)) {
      throw new DatabaseConfigurationError('DATABASE_URL contains a duplicate or unsupported connection option.');
    }
    seen.add(key);
  }

  const queryPort = url.searchParams.get('port');
  const port = queryPort ?? (url.port || '5432');
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535
      || (url.port && Number(url.port) !== Number(port))) {
    throw new DatabaseConfigurationError('DATABASE_URL contains an invalid or conflicting PostgreSQL port.');
  }
  url.port = String(Number(port));
  if (queryPort !== null) url.searchParams.delete('port');

  validateTlsOptions(url.searchParams);
  return url.toString();
}

function validateTlsOptions(options: URLSearchParams): void {
  const invalid = () => new DatabaseConfigurationError('DATABASE_URL contains invalid PostgreSQL SSL options.');
  const sslMode = options.get('sslmode');
  // The pinned parser recognizes "0" as boolean false, but leaves "false" as a string.
  if (options.get('ssl') === 'false') options.set('ssl', '0');
  const ssl = options.get('ssl');
  const requestedNegotiation = options.get('sslnegotiation');
  const effectiveNegotiation = requestedNegotiation ?? (process.env.PGSSLNEGOTIATION || null);
  if ((sslMode !== null && !sslModes.has(sslMode))
      || (ssl !== null && !['0', '1', 'true'].includes(ssl))
      || (effectiveNegotiation !== null && !['postgres', 'direct'].includes(effectiveNegotiation))) {
    throw invalid();
  }

  const files = ['sslrootcert', 'sslcert', 'sslkey'].map((option) => options.get(option));
  const hasTlsMaterial = files.some(Boolean);

  // Explicit direct negotiation enables TLS by default. pg's environment fallback does not.
  const envMode = process.env.PGSSLMODE;
  const envEnablesTls = envMode !== undefined && envMode !== 'disable' && sslModes.has(envMode);
  const tlsEnabled = sslMode !== 'disable' && (sslMode !== null || hasTlsMaterial
    || (ssl !== null ? ssl !== '0' : requestedNegotiation === 'direct' || envEnablesTls));
  if ((ssl === '0' && tlsEnabled) || (effectiveNegotiation === 'direct' && !tlsEnabled)) throw invalid();

  let material: (string | undefined)[];
  try {
    // pg loads these three options as UTF-8 PEM strings.
    material = files.map((path) => path ? readFileSync(path, 'utf8') : undefined);
  } catch {
    throw invalid();
  }
  const [ca, cert, key] = material;

  // pg-connection-string 2.14.1 requires a nonempty CA only for libpq verify-ca.
  if (options.get('uselibpqcompat') === 'true' && sslMode === 'verify-ca' && !ca) throw invalid();
  if (!hasTlsMaterial) return;

  // pg passes the key to Node without a passphrase.
  if (key && /-----BEGIN ENCRYPTED PRIVATE KEY-----|^Proc-Type:\s*4,\s*ENCRYPTED\s*$/m.test(key)) {
    throw new DatabaseConfigurationError(
      'DATABASE_URL uses an encrypted PostgreSQL TLS private key. Configure an unencrypted PEM key.',
    );
  }
  try {
    if (ca !== undefined) validatePemCertificates(ca);
    if (cert !== undefined) validatePemCertificates(cert);
    if (key !== undefined && !key.trim()) throw invalid();
    createSecureContext({ ca, cert, key });
  } catch {
    throw invalid();
  }
}

function validatePemCertificates(pem: string): void {
  const blocks = pem.match(/-----BEGIN (CERTIFICATE|TRUSTED CERTIFICATE|X509 CERTIFICATE)-----[^-]+-----END \1-----/g);
  const markers = pem.match(/-----(?:BEGIN|END) (?:CERTIFICATE|TRUSTED CERTIFICATE|X509 CERTIFICATE)-----/g);
  // Node's TLS context can silently ignore malformed CA blocks. Parse every certificate explicitly.
  if (!blocks || markers?.length !== blocks.length * 2) throw new Error('Invalid certificate bundle.');
  for (const block of blocks) new X509Certificate(block);
}

class TransactionAwarePrismaPg extends PrismaPg {
  override async connect() {
    const adapter = await super.connect();
    const startTransaction = adapter.startTransaction.bind(adapter);
    // Prisma starts interactive transactions before running any query extension.
    adapter.startTransaction = async (isolationLevel) => {
      try {
        return await startTransaction(isolationLevel);
      } catch (error) {
        throw normalizeDatabaseError(error);
      }
    };
    return adapter;
  }
}

function createDatabase(value: string | undefined) {
  const adapter = new TransactionAwarePrismaPg({
    connectionString: validateDatabaseUrl(value),
    connectionTimeoutMillis: 5_000,
  });
  return new PrismaClient({ adapter }).$extends({
    query: {
      async $allOperations({ args, query }) {
        try {
          return await query(args);
        } catch (error) {
          throw normalizeDatabaseError(error);
        }
      },
    },
  });
}

export function getDatabase(value = process.env.DATABASE_URL) {
  if (disconnection) {
    throw new Error('The database is shutting down.');
  }
  return database ??= createDatabase(value);
}

export function disconnectDatabase(): Promise<void> {
  disconnection ??= database?.$disconnect().finally(() => {
    database = undefined;
    disconnection = undefined;
  });
  return disconnection ?? Promise.resolve();
}

const connectivityCodes = new Set(['P1000', 'P1001', 'P1002', 'P1003', 'P1011', 'P1017', 'P2024', 'P2037']);
const adapterConnectivityKinds = new Set([
  'AuthenticationFailed', 'DatabaseDoesNotExist', 'DatabaseNotReachable', 'ConnectionClosed',
  'SocketTimeout', 'TlsConnectionError', 'TooManyConnections',
]);

export function normalizeDatabaseError(error: unknown): unknown {
  return isDatabaseConnectivityError(error) ? new DatabaseUnavailableError(error) : error;
}

function isAdapterConnectivityCause(cause: unknown): boolean {
  return !!cause && typeof cause === 'object' && 'kind' in cause
    && typeof cause.kind === 'string' && adapterConnectivityKinds.has(cause.kind);
}

function isDatabaseConnectivityError(error: unknown): boolean {
  if (error instanceof Error && error.name === 'DriverAdapterError') {
    return isAdapterConnectivityCause(error.cause);
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (connectivityCodes.has(error.code)) return true;
    const adapter = error.meta?.driverAdapterError;
    if (error.code !== 'P2010' || !adapter || typeof adapter !== 'object' || !('cause' in adapter)) return false;
    return isAdapterConnectivityCause(adapter.cause);
  }
  if (error instanceof Prisma.PrismaClientInitializationError) {
    return error.errorCode !== undefined && connectivityCodes.has(error.errorCode);
  }
  // Pinned pg and pg-pool report these connection failures as uncoded Errors.
  return error instanceof Error && error.constructor === Error
    && (error.message === 'Connection terminated unexpectedly'
      || error.message === 'timeout exceeded when trying to connect'
      || (error.message === 'Connection terminated due to connection timeout'
        && error.cause instanceof Error && error.cause.message === 'Connection terminated unexpectedly'));
}
