export function accountIdentifier(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const key = value.trim().toLowerCase();
  if (key && key.length <= 254 && !/[\s\u0000-\u001f\u007f]/u.test(key)) return key;
}

export function validPassword(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= 1024;
}
