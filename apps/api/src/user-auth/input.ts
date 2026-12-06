import { accountEmail, accountIdentifier, mobileKey, validPassword } from '../account-input.js';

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

export function mobileChangeInput(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1) return;
  return mobileKey((body as Record<string, unknown>).mobile);
}

export function mobileChangeVerification(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 2) return;
  const { challengeId, code } = body as Record<string, unknown>;
  if (typeof challengeId === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(challengeId)
      && typeof code === 'string' && /^[0-9]{6}$/.test(code)) {
    return { challengeId: challengeId.toLowerCase(), code };
  }
}

export type MobileChangeVerification = NonNullable<ReturnType<typeof mobileChangeVerification>>;
