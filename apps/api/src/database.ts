import { X509Certificate } from 'node:crypto';
import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { createSecureContext, type ConnectionOptions } from 'node:tls';
import { PrismaPg } from '@prisma/adapter-pg';
import { DatabaseConfigurationError, DatabaseUnavailableError } from './database-error.ts';
import { Prisma, PrismaClient } from './generated/prisma/client.ts';

let database: ReturnType<typeof createDatabase> | undefined;
let disconnection: Promise<void> | undefined;

const reservedOptions = new Set([
  'host', 'database', 'dbname', 'user', 'password', 'connectionString', 'connectionTimeoutMillis', 'connect_timeout',
]);
const sslModes = new Set(['disable', 'prefer', 'require', 'verify-ca', 'verify-full', 'no-verify']);
const tlsOptionNames = new Set(['ssl', 'sslmode', 'sslnegotiation', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']);
const certificateLabels = new Set(['CERTIFICATE', 'X509 CERTIFICATE', 'TRUSTED CERTIFICATE']);
const pemLabels = {
  // Node accepts the same certificate labels for CA bundles and client chains.
  ca: certificateLabels,
  cert: certificateLabels,
  key: new Set(['PRIVATE KEY', 'RSA PRIVATE KEY', 'EC PRIVATE KEY', 'DSA PRIVATE KEY']),
};

function validateDatabaseUrl(value: string | undefined) {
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

  for (const field of url.search.slice(1).split('&')) {
    const rawName = field.split('=', 1)[0];
    const name = decodeURIComponent(rawName.replace(/\+/g, ' ')).toLowerCase();
    if (tlsOptionNames.has(name) && rawName !== name) {
      throw new DatabaseConfigurationError('DATABASE_URL must use lowercase, unencoded PostgreSQL SSL option names.');
    }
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

  const tlsConfig = validateTlsOptions(url.searchParams);
  return { connectionString: url.toString(), ...tlsConfig };
}

function validateTlsOptions(options: URLSearchParams): {
  ssl: ConnectionOptions;
  sslnegotiation: 'direct' | 'postgres' | undefined;
} | undefined {
  const invalid = () => new DatabaseConfigurationError('DATABASE_URL contains invalid PostgreSQL SSL options.');
  const sslMode = options.get('sslmode');
  // The pinned parser recognizes "0" as boolean false, but leaves "false" as a string.
  if (options.get('ssl') === 'false') options.set('ssl', '0');
  const ssl = options.get('ssl');
  const requestedNegotiation = options.get('sslnegotiation');
  const effectiveNegotiation = requestedNegotiation ?? (process.env.PGSSLNEGOTIATION || null);
  const libpqCompat = options.get('uselibpqcompat') === 'true';
  if ((sslMode !== null && !sslModes.has(sslMode))
      || (ssl !== null && !['0', '1', 'true'].includes(ssl))
      || (effectiveNegotiation !== null && !['postgres', 'direct'].includes(effectiveNegotiation))) {
    throw invalid();
  }

  const caPath = options.get('sslrootcert');
  const certPath = options.get('sslcert');
  const keyPath = options.get('sslkey');
  const hasTlsMaterial = Boolean(caPath || certPath || keyPath);

  // Explicit direct negotiation enables TLS by default. pg's environment fallback does not.
  const envMode = process.env.PGSSLMODE;
  const envEnablesTls = envMode !== undefined && envMode !== 'disable' && sslModes.has(envMode);
  const tlsEnabled = sslMode !== 'disable' && (sslMode !== null || hasTlsMaterial
    || (ssl !== null ? ssl !== '0' : requestedNegotiation === 'direct' || envEnablesTls));
  if ((ssl === '0' && tlsEnabled) || (sslMode === 'disable' && (hasTlsMaterial || ssl === '1' || ssl === 'true'))
      || (effectiveNegotiation === 'direct' && !tlsEnabled)) throw invalid();

  // pg-connection-string 2.14.1 requires a nonempty CA only for libpq verify-ca.
  if (libpqCompat && sslMode === 'verify-ca' && !caPath) throw invalid();
  if (!hasTlsMaterial) return;

  let tls: ConnectionOptions;
  try {
    const ca = caPath ? readTlsFile(caPath, 1024 * 1024) : undefined;
    const cert = certPath ? readTlsFile(certPath, 256 * 1024) : undefined;
    const key = keyPath ? readTlsFile(keyPath, 64 * 1024) : undefined;
    if (ca !== undefined) validatePemCertificates(ca, 'ca');
    if (cert !== undefined) validatePemCertificates(cert, 'cert');
    if (key !== undefined && readPemBlocks(key, 'key').length !== 1) throw invalid();
    tls = { ca, cert, key };
    createSecureContext(tls);
  } catch (error) {
    if (error instanceof DatabaseConfigurationError) throw error;
    throw invalid();
  }

  // Give pg the checked PEM strings so it cannot reopen unchecked paths. Match
  // the pinned parser's trust and hostname defaults for file-based SSL.
  for (const name of tlsOptionNames) options.delete(name);
  if (libpqCompat) {
    if (sslMode === 'prefer' || (sslMode === 'require' && !tls.ca)) tls.rejectUnauthorized = false;
    if (sslMode === 'verify-ca' || (sslMode === 'require' && tls.ca)) tls.checkServerIdentity = () => undefined;
  } else if (sslMode === 'no-verify') {
    tls.rejectUnauthorized = false;
  }
  const sslnegotiation = requestedNegotiation === 'direct' || requestedNegotiation === 'postgres'
    ? requestedNegotiation : undefined;
  return { ssl: tls, sslnegotiation };
}

function readTlsFile(path: string, limit: number): string {
  if (path.startsWith('\\\\.\\') || path.toLowerCase().startsWith('\\\\?\\pipe\\') || !statSync(path).isFile()) {
    throw new Error('Invalid TLS file type or size.');
  }
  const fd = openSync(path, 'r');
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > limit) throw new Error('Invalid TLS file type or size.');
    const bytes = Buffer.allocUnsafe(limit + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (count === 0) return bytes.toString('utf8', 0, offset);
      offset += count;
    }
    throw new Error('TLS file exceeds its size limit.');
  } finally {
    closeSync(fd);
  }
}

function validatePemCertificates(pem: string, role: 'ca' | 'cert'): void {
  // Node's TLS context can silently ignore malformed CA blocks. Parse every certificate explicitly.
  for (const block of readPemBlocks(pem, role)) new X509Certificate(block);
}

function readPemBlocks(pem: string, role: keyof typeof pemLabels): string[] {
  const allowedLabels = pemLabels[role];
  const blocks: string[] = [];
  let label: string | undefined;
  let body: string[] = [];
  for (const line of pem.split(/\r?\n/)) {
    if (/^[ \t]*$/.test(line)) continue;
    if (label === undefined) {
      label = /^-----BEGIN ([A-Z0-9 ]+)-----[ \t]*$/.exec(line)?.[1];
      if (role === 'key' && label === 'ENCRYPTED PRIVATE KEY') throw encryptedKeyError();
      if (label === undefined || !allowedLabels.has(label)) throw new Error('Unexpected PEM block.');
      body = [];
    } else if (/^-----END ([A-Z0-9 ]+)-----[ \t]*$/.exec(line)?.[1] === label) {
      const base64 = body.join('');
      const der = Buffer.from(base64, 'base64');
      if (der.toString('base64') !== base64) throw new Error('Invalid PEM encoding.');

      // Reject data OpenSSL might ignore after the first ASN.1 object. Trusted CA files may
      // append OpenSSL X509_AUX trust metadata as a second SEQUENCE in the same PEM block.
      const end = asn1SequenceEnd(der, 0);
      const materialEnd = label === 'TRUSTED CERTIFICATE' && end < der.length ? asn1SequenceEnd(der, end) : end;
      if (materialEnd !== der.length) throw new Error('Unexpected data in PEM block.');
      blocks.push(`-----BEGIN ${label}-----\n${body.join('\n')}\n-----END ${label}-----`);
      label = undefined;
    } else {
      if (role === 'key' && /^Proc-Type:[ \t]*4,[ \t]*ENCRYPTED[ \t]*$/.test(line)) {
        throw encryptedKeyError();
      }
      if (!/^[A-Za-z0-9+/= \t]+$/.test(line)) throw new Error('Invalid PEM body.');
      body.push(line.replace(/[ \t]/g, ''));
    }
  }
  if (label !== undefined || blocks.length === 0) throw new Error('Incomplete or empty PEM file.');
  return blocks;
}

function asn1SequenceEnd(bytes: Buffer, start: number): number {
  if (bytes[start] !== 0x30) throw new Error('Invalid PEM sequence.');
  let cursor = start;
  let depth = 0;
  do {
    const tag = bytes[cursor++];
    if (tag === undefined) throw new Error('Incomplete PEM sequence.');
    if (tag === 0) {
      if (!depth || bytes[cursor++] !== 0) throw new Error('Invalid PEM sequence terminator.');
      depth--;
      continue;
    }
    if ((tag & 0x1f) === 0x1f) {
      while (cursor < bytes.length && (bytes[cursor++] & 0x80)) { /* Skip extended tag bytes. */ }
    }
    const size = bytes[cursor++];
    if (size === undefined || size === 0xff) throw new Error('Invalid PEM length.');
    if (size === 0x80) {
      // OpenSSL also accepts BER sequences with an end-of-contents marker instead of a length.
      if (!(tag & 0x20)) throw new Error('Invalid indefinite PEM length.');
      depth++;
      continue;
    }
    let length = size;
    if (size > 0x80) {
      const width = size & 0x7f;
      const lengthEnd = cursor + width;
      // TLS material is bounded well below the maximum length representable in four bytes.
      if (width > 4 || lengthEnd > bytes.length || bytes[cursor] === 0) throw new Error('Invalid PEM length.');
      length = 0;
      while (cursor < lengthEnd) {
        length = length * 256 + bytes[cursor++];
        if (length > bytes.length) throw new Error('Invalid PEM size.');
      }
      if (length < 0x80) throw new Error('Non-minimal PEM length.');
    }
    cursor += length;
    if (cursor > bytes.length) throw new Error('Incomplete PEM data.');
  } while (depth > 0);
  return cursor;
}

function encryptedKeyError(): DatabaseConfigurationError {
  // pg passes the key to Node without a passphrase.
  return new DatabaseConfigurationError(
    'DATABASE_URL uses an encrypted PostgreSQL TLS private key. Configure an unencrypted PEM key.',
  );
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
    ...validateDatabaseUrl(value),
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
