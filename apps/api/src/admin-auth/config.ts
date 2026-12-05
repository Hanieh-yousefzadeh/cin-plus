export class AdminAuthConfigurationError extends Error {}

export function readAdminAuthConfig(env = process.env) {
  function positiveInteger(key: string, fallback: number, maximum: number): number {
    const raw = env[key] ?? String(fallback);
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1 || value > maximum) {
      throw new AdminAuthConfigurationError(`${key} must be an integer between 1 and ${maximum}.`);
    }
    return value;
  }

  return {
    failureThreshold: positiveInteger('ADMIN_LOGIN_FAILURE_THRESHOLD', 5, 2_147_483_647),
    lockSeconds: positiveInteger('ADMIN_LOGIN_LOCK_SECONDS', 900, 2_147_483_647),
    sessionSeconds: positiveInteger('ADMIN_SESSION_TTL_SECONDS', 3_600, 2_147_483_647),
  };
}

export type AdminAuthConfig = ReturnType<typeof readAdminAuthConfig>;
