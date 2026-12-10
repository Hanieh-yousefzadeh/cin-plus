import { accountEmail, accountIdentifier, mobileKey, validPassword } from '../account-input.ts';

export function registrationInput(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  const { username, mobile, password, passwordConfirmation, email } = body as Record<string, unknown>;
  const usernameKey = accountIdentifier(username);
  const mobileNumber = mobileKey(mobile);
  const emailKey = accountEmail(email);
  if (!usernameKey || !mobileNumber || !validPassword(password) || password !== passwordConfirmation) return;
  if (!emailKey) return;
  return { usernameKey, mobileKey: mobileNumber, password, emailKey };
}

export type RegistrationInput = NonNullable<ReturnType<typeof registrationInput>>;
