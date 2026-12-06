import { accountEmail, accountIdentifier, validPassword } from '../account-input.js';

export function userIdentity(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  const { username, email } = body as Record<string, unknown>;
  const usernameKey = accountIdentifier(username);
  const emailKey = accountEmail(email);
  if (usernameKey && emailKey) return { usernameKey, emailKey };
}

export function userLoginInput(body: unknown) {
  const identity = userIdentity(body);
  if (!identity) return;
  const { password } = body as Record<string, unknown>;
  if (validPassword(password)) return { ...identity, password };
}

export type UserIdentity = NonNullable<ReturnType<typeof userIdentity>>;
export type UserLoginInput = NonNullable<ReturnType<typeof userLoginInput>>;

export function passwordChangeInput(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  if (Object.keys(body).length !== 2) return;
  const { currentPassword, newPassword } = body as Record<string, unknown>;
  if (validPassword(currentPassword) && validPassword(newPassword)) return { currentPassword, newPassword };
}

export type PasswordChangeInput = NonNullable<ReturnType<typeof passwordChangeInput>>;
