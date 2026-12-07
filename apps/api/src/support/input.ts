import { CatalogError, fields, invalid } from '../catalog/input.js';

export const messageLimit = 10000;

export function supportMessageInput(value: unknown) {
  const { body } = fields(value, ['body']);
  if (typeof body !== 'string' || !body.isWellFormed() || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(body)) invalid();
  const result = body.trim().normalize('NFC');
  if (!result || result.length > messageLimit) invalid();
  return result;
}

export function supportReplyInput(value: unknown): { body: string; deliveryChannel: 'email' | 'sms' | undefined } {
  const { body, deliveryChannel } = fields(value, ['body', 'deliveryChannel']);
  if (deliveryChannel !== undefined && deliveryChannel !== 'email' && deliveryChannel !== 'sms') invalid();
  return { body: supportMessageInput({ body }), deliveryChannel };
}

export function messageIdempotencyKey(value: string | undefined) {
  if (!value || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) || value.length !== 36) {
    throw new CatalogError(400, 'Idempotency-Key header must contain one UUID.');
  }
  return value.toLowerCase();
}
