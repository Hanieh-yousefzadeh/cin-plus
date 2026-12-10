import { readAuthConfig, type AuthConfig } from '../auth-config.ts';

export function readAdminAuthConfig(env = process.env) {
  return readAuthConfig('ADMIN', env);
}

export type AdminAuthConfig = AuthConfig;
