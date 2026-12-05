import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

export const otpLifetime = 5 * 60_000;
export const otpCooldown = 60_000;
export const otpSendWindow = 15 * 60_000;
export const maxOtpSends = 3;
export const maxOtpAttempts = 5;

export function otpCode(): string {
  return randomInt(1_000_000).toString().padStart(6, '0');
}

export function otpDigest(key: Uint8Array, purpose: string, id: string, owner: string, mobile: string, code: string) {
  return createHmac('sha256', key).update(JSON.stringify([purpose, id, owner, mobile, code])).digest();
}

export function matchesOtp(digest: Buffer, stored: Uint8Array): boolean {
  return stored.length === digest.length && timingSafeEqual(stored, digest);
}
