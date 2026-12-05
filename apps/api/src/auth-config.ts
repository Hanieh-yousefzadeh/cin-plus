export class AuthConfigurationError extends Error {}

export function readAuthConfig(domain: 'ADMIN' | 'USER', env = process.env) {
  function positiveInteger(option: string, fallback: number): number {
    const key = `${domain}_${option}`;
    const raw = env[key] ?? String(fallback);
    const value = Number(raw);
    const maximum = 2_147_483_647;
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1 || value > maximum) {
      throw new AuthConfigurationError(`${key} must be an integer between 1 and ${maximum}.`);
    }
    return value;
  }

  return {
    failureThreshold: positiveInteger('LOGIN_FAILURE_THRESHOLD', 5),
    lockSeconds: positiveInteger('LOGIN_LOCK_SECONDS', 900),
    sessionSeconds: positiveInteger('SESSION_TTL_SECONDS', 3_600),
  };
}

export type AuthConfig = ReturnType<typeof readAuthConfig>;
