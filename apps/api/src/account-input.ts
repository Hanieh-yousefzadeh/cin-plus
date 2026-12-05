export function accountIdentifier(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const key = value.trim().toLowerCase();
  if (key && key.length <= 254 && !/[\s\u0000-\u001f\u007f]/u.test(key)) return key;
}

export function validPassword(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= 1024;
}

export function accountEmail(value: unknown): string | undefined {
  const key = accountIdentifier(value);
  if (key && /^[^@]+@[^@.]+(?:\.[^@.]+)+$/.test(key)) return key;
}

export function mobileKey(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 64) return;
  let number = value.trim()
    .replace(/[۰-۹٠-٩]/gu, digit => String(digit.charCodeAt(0) & 0xf))
    .replace(/[ ()-]/g, '');
  if (/^09\d{9}$/.test(number)) number = '+98' + number.slice(1);
  else if (number.startsWith('00')) number = '+' + number.slice(2);
  if (number.startsWith('+98') && !/^\+989\d{9}$/.test(number)) return;
  if (/^\+[1-9]\d{7,14}$/.test(number)) return number;
}
