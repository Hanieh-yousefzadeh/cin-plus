import { adminSecurity, errors, jsonResponse, pathId } from '../catalog/openapi.js';
import { PaymentReceiptDeliveryState, PaymentReceiptHoldReason, SubscriptionOrderStatus } from '../generated/prisma/enums.js';

export const id = { type: 'string', format: 'uuid' };
export const date = { type: 'string', format: 'date-time' };
export const string = { type: 'string' };
export const amount = { type: 'string', pattern: '^[0-9]+$' };
export const nullable = (schema: object) => ({ ...schema, nullable: true });
export const object = (properties: object) => ({ type: 'object', properties, required: Object.keys(properties) });
export const paged = (item: object) => object({ items: { type: 'array', items: item }, nextCursor: nullable(id) });
const bool = { type: 'boolean' };
const view = object({
  id, user_id: id, plan_id: id, plan_name_snapshot: string, term_snapshot: string, amount_snapshot: amount,
  unit_snapshot: string, status: string, nonpayable_reason: nullable(string), created_at: date,
  payment_start_deadline: date, selected_attempt_id: nullable(id), selected_receipt_id: nullable(id),
  user: { type: 'object', properties: { deleted: bool, username: string }, required: ['deleted'] },
  counts: object({ attempts: { type: 'integer' }, periods: { type: 'integer' }, receipts: { type: 'integer' } }),
  paidUndelivered: bool,
});
const attempt = object({ id, status: string, provider: string, merchant_scope: string, gateway_ref: nullable(string),
  started_at: date, verified_at: nullable(date), plan_review_required_at: nullable(date) });
const receipt = object({ id, order_id: id, attempt_id: id, provider: string, merchant_scope: string, receipt_ref: string,
  amount, unit: string, gateway_paid_at: nullable(date), verified_at: date, delivery_state: string, hold_reason: nullable(string) });
const period = object({ id, starts_at: nullable(date), ends_at: nullable(date), first_started_at: nullable(date),
  admin_approved_at: nullable(date), funding_receipt_id: id, funding_attempt_id: id });
const conflict = object({ id, existing_receipt_id: id, observed_order_id: id, observed_attempt_id: id, observed_amount: amount,
  observed_unit: string, observed_paid_at: nullable(date), first_verified_at: date, resolved_at: nullable(date),
  existingReceipt: object({ order_id: id, receipt_ref: string, provider: string, merchant_scope: string }) });
const query = (name: string, schema: object) => ({ name, in: 'query', schema });
const choices = (values: string[]) => ({ type: 'string', enum: values });
const boolQuery = choices(['true', 'false']);
const pageParams = [query('limit', { type: 'integer', minimum: 1, maximum: 100, default: 25 }), query('cursor', id)];
function get(summary: string, schema: object, parameters: object[]) {
  return { get: { summary, security: adminSecurity, parameters, responses: { ...errors, '200': jsonResponse(summary, schema) } } };
}

export const financePaths = {
  '/admin/finance/orders': get('List financial orders', paged(view), [
    ...pageParams, ...['orderId', 'userId', 'attemptId', 'planId'].map(name => query(name, id)),
    ...['provider', 'merchantScope', 'reference'].map(name => query(name, string)),
    query('status', choices(Object.values(SubscriptionOrderStatus))), query('deliveryState', choices(Object.values(PaymentReceiptDeliveryState))),
    query('holdReason', choices(Object.values(PaymentReceiptHoldReason))), query('refundStatus', choices(['none', 'confirmed'])),
    query('paidUndelivered', boolQuery), query('from', date), query('to', date),
  ]),
  '/admin/finance/orders/{id}': get('Inspect financial order', object({ ...view.properties, attempts: paged(attempt),
    receipts: paged(receipt), periods: paged(period), conflicts: paged(conflict), refunds: paged({ type: 'object' }),
    actions: paged({ type: 'object' }) }), [pathId()]),
  '/admin/finance/orders/{id}/attempts': get('List order attempts', paged(attempt), [pathId(), ...pageParams]),
  '/admin/finance/orders/{id}/receipts': get('List order receipts', paged(receipt), [pathId(), ...pageParams]),
  '/admin/finance/orders/{id}/periods': get('List order periods', paged(period), [pathId(), ...pageParams]),
  '/admin/finance/orders/{id}/actions': get('List financial order actions', paged({ type: 'object' }), [pathId(), ...pageParams]),
  '/admin/finance/receipt-conflicts': get('List receipt conflicts', paged(conflict), [...pageParams, query('open', boolQuery), query('orderId', id)]),
  '/admin/finance/receipt-conflicts/{id}': get('Inspect receipt conflict', conflict, [pathId()]),
};
