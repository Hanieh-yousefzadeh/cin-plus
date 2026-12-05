import { accountIdentifier, validPassword } from '../account-input.js';

function mobileKey(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 64) return;
  let number = value.trim()
    .replace(/[۰-۹٠-٩]/gu, digit => String(digit.charCodeAt(0) & 0xf))
    .replace(/[ ()-]/g, '');
  if (/^09\d{9}$/.test(number)) number = '+98' + number.slice(1);
  else if (number.startsWith('00')) number = '+' + number.slice(2);
  if (number.startsWith('+98') && !/^\+989\d{9}$/.test(number)) return;
  if (/^\+[1-9]\d{7,14}$/.test(number)) return number;
}

export function registrationInput(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  const { username, mobile, password, passwordConfirmation, email } = body as Record<string, unknown>;
  const usernameKey = accountIdentifier(username);
  const mobileNumber = mobileKey(mobile);
  const emailKey = accountIdentifier(email);
  if (!usernameKey || !mobileNumber || !validPassword(password) || password !== passwordConfirmation) return;
  if (email !== undefined && (!emailKey || !/^[^@]+@[^@.]+(?:\.[^@.]+)+$/.test(emailKey))) return;
  return { usernameKey, mobileKey: mobileNumber, password, emailKey };
}

export type RegistrationInput = NonNullable<ReturnType<typeof registrationInput>>;
