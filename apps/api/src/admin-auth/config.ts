import { readAuthConfig, type AuthConfig } from '../auth-config.js';

export function readAdminAuthConfig(env = process.env) {
  return readAuthConfig('ADMIN', env);
}

export type AdminAuthConfig = AuthConfig;
