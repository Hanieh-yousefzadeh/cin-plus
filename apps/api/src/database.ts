import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/prisma/client.js';

export class DatabaseConfigurationError extends Error {}

let database: PrismaClient | undefined;
let disconnection: Promise<void> | undefined;

function validateDatabaseUrl(value: string | undefined): string {
  if (!value?.trim()) {
    throw new DatabaseConfigurationError('DATABASE_URL is required.');
  }

  const url = URL.parse(value);
  if (!url || !['postgresql:', 'postgres:'].includes(url.protocol)
      || !url.hostname || url.pathname.length < 2 || url.port === '0' || url.hash) {
    throw new DatabaseConfigurationError('DATABASE_URL must be a valid PostgreSQL connection URL with a database name.');
  }

  try {
    decodeURIComponent(url.username);
    decodeURIComponent(url.password);
    decodeURIComponent(url.pathname);
    decodeURIComponent(url.search);
  } catch {
    throw new DatabaseConfigurationError('DATABASE_URL contains invalid URL encoding.');
  }
  return value;
}

export function getDatabase(value = process.env.DATABASE_URL): PrismaClient {
  if (disconnection) {
    throw new Error('The database is shutting down.');
  }
  if (!database) {
    const adapter = new PrismaPg({
      connectionString: validateDatabaseUrl(value),
      connectionTimeoutMillis: 5_000,
    });
    database = new PrismaClient({ adapter });
  }
  return database;
}

export function disconnectDatabase(): Promise<void> {
  disconnection ??= database?.$disconnect().finally(() => {
    database = undefined;
    disconnection = undefined;
  });
  return disconnection ?? Promise.resolve();
}

const connectivityCodes = new Set(['P1000', 'P1001', 'P1002', 'P1003', 'P1011', 'P1017', 'P2024', 'P2037']);

export function isDatabaseConnectivityError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return connectivityCodes.has(error.code);
  }
  return error instanceof Prisma.PrismaClientInitializationError
    && error.errorCode !== undefined && connectivityCodes.has(error.errorCode);
}
