export class DatabaseConfigurationError extends Error {}

export class DatabaseUnavailableError extends Error {
  constructor(cause: unknown) {
    super('Database connection unavailable.', { cause });
  }
}
