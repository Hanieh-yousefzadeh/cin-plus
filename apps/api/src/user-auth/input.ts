import { accountEmail, accountIdentifier, mobileKey, validPassword } from '../account-input.js';

export function userLoginInput(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  const { username, mobile, password, email } = body as Record<string, unknown>;
  const usernameKey = accountIdentifier(username);
  const registeredMobile = mobileKey(mobile);
  const hasEmail = email !== undefined && !(typeof email === 'string' && !email.trim());
  const emailKey = hasEmail ? accountEmail(email) : undefined;
  if (!usernameKey || !registeredMobile || !validPassword(password) || (hasEmail && !emailKey)) return;
  return { usernameKey, mobileKey: registeredMobile, password, emailKey };
}

export type UserLoginInput = NonNullable<ReturnType<typeof userLoginInput>>;
