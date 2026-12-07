import { CatalogError, fields, uuid } from '../catalog/input.js';

export function subscriptionOrderInput(body: unknown, key: string | undefined) {
  if (key?.length !== 36 || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key)) {
    throw new CatalogError(400, 'Idempotency-Key header must contain one UUID.');
  }
  const { planId } = fields(body, ['planId']);
  return { planId: uuid(planId), key: key.toLowerCase() };
}
