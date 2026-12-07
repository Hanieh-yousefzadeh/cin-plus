import { CatalogError, fields, uuid } from '../catalog/input.js';

export function subscriptionIdempotencyKey(key: string | undefined) {
  if (key?.length !== 36 || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key)) {
    throw new CatalogError(400, 'Idempotency-Key header must contain one UUID.');
  }
  return key.toLowerCase();
}

export function subscriptionOrderInput(body: unknown, key: string | undefined) {
  const requestKey = subscriptionIdempotencyKey(key);
  const { planId } = fields(body, ['planId']);
  return { planId: uuid(planId), key: requestKey };
}
