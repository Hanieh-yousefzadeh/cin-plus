import { accountEmail, accountIdentifier, mobileKey, validPassword } from '../account-input.ts';

export function userIdentity(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  const { username, email } = body as Record<string, unknown>;
  const usernameKey = accountIdentifier(username);
  const emailKey = accountEmail(email);
  if (usernameKey && emailKey) return { usernameKey, emailKey };
}

export function userLoginInput(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  const { password, identifier, identifierType } = body as Record<string, unknown>;
  if (!validPassword(password)) return;
  if (identifierType === 'username' && Object.keys(body).length === 3) {
    const usernameKey = accountIdentifier(identifier);
    if (usernameKey) return { usernameKey, password };
  } else if (identifierType === 'email' && Object.keys(body).length === 3) {
    const emailKey = accountEmail(identifier);
    if (emailKey) return { emailKey, password };
  } else if (identifier === undefined && identifierType === undefined) {
    const identity = userIdentity(body);
    if (identity) return { ...identity, password };
  }
}

export function loginOtpIdentity(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  const { mobile } = body as Record<string, unknown>;
  if ('username' in body || 'email' in body) return userIdentity(body);
  if (Object.keys(body).some(key => key !== 'mobile' && key !== 'code')) return;
  const mobileKeyValue = mobileKey(mobile);
  if (mobileKeyValue) return { mobileKey: mobileKeyValue };
}

export type LoginOtpIdentity = NonNullable<ReturnType<typeof loginOtpIdentity>>;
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

export function emailChangeInput(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 2) return;
  const { email, currentPassword } = body as Record<string, unknown>;
  const normalized = accountEmail(email);
  if (normalized && validPassword(currentPassword)) return { email: normalized, currentPassword };
}

export type EmailChangeInput = NonNullable<ReturnType<typeof emailChangeInput>>;

export function emailChangeToken(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1) return;
  const { token } = body as Record<string, unknown>;
  if (typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token)) return token;
}
