import { adminSecurity, errors, jsonBody, jsonResponse, pathId } from '../catalog/openapi.ts';
import { FinancialConflictResolution, PaymentReceiptDeliveryState, PaymentReceiptHoldReason, SubscriptionOrderStatus } from '../generated/prisma/enums.ts';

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
  amount, unit: string, gateway_paid_at: nullable(date), verified_at: date, delivery_state: string, hold_reason: nullable(string), refundStatus: { type: 'string', enum: ['none', 'confirmed'] } });
const period = object({ id, starts_at: nullable(date), ends_at: nullable(date), first_started_at: nullable(date),
  admin_approved_at: nullable(date), funding_receipt_id: id, funding_attempt_id: id, revoked_at: nullable(date), revoked_by_refund_id: nullable(id) });
const refundFields = { id, receipt_id: id, provider: string, merchant_scope: string, refund_ref: string,
  amount, unit: string, refunded_at: date, verified_at: date };
const refund = object(refundFields);
const refundEvidence = object({ ...refundFields, reason: string, original_refund_id: nullable(id) });
const conflict = object({ id, existing_receipt_id: id, observed_order_id: id, observed_attempt_id: id, observed_amount: amount,
  observed_unit: string, observed_paid_at: nullable(date), first_verified_at: date, resolved_at: nullable(date), resolution: nullable({ type: 'string', enum: Object.values(FinancialConflictResolution) }),
  existingReceipt: object({ order_id: id, receipt_ref: string, provider: string, merchant_scope: string }) });
const query = (name: string, schema: object) => ({ name, in: 'query', schema });
const choices = (values: string[]) => ({ type: 'string', enum: values });
const boolQuery = choices(['true', 'false']);
const pageParams = [query('limit', { type: 'integer', minimum: 1, maximum: 100, default: 25 }), query('cursor', id)];
function get(summary: string, schema: object, parameters: object[]) {
  return { get: { summary, security: adminSecurity, parameters, responses: { ...errors, '200': jsonResponse(summary, schema) } } };
}

const action = object({
  id, admin_id: id, operation: string, order_id: id, target_id: id, conflict_id: nullable(id), period_id: nullable(id),
  ticket_id: nullable(id), reason: nullable(string), created_at: date, result: { type: 'object' }, http_status: { type: 'integer' },
});
export function mutation(summary: string, properties: object, required: string[], response: object) {
  return { post: { summary, security: adminSecurity,
    parameters: [pathId(), { name: 'Idempotency-Key', in: 'header', required: true, schema: id }],
    requestBody: jsonBody({ ...properties, reason: { type: 'string', maxLength: 1000 }, ticketId: id }, required),
    responses: { ...errors, '200': jsonResponse(summary, response),
      '409': jsonResponse('Financial action rejected or idempotency conflict', { type: 'object',
        properties: { actionId: id, error: string }, required: ['error'] }) },
  } };
}

export const financePaths = {
  '/admin/finance/orders': get('List financial orders', { oneOf: [paged(view), object({
    items: { type: 'array', items: view }, page: { type: 'integer', minimum: 1 },
    pageCount: { type: 'integer', minimum: 1 }, pageSize: { type: 'integer', minimum: 1, maximum: 100 },
    total: { type: 'integer', minimum: 0 },
  })] }, [
    ...pageParams, query('page', { type: 'integer', minimum: 1, maximum: 999999999,
      description: 'Enables numbered pagination. Cannot be combined with cursor.' }),
    ...['orderId', 'userId', 'attemptId', 'planId'].map(name => query(name, id)),
    ...['provider', 'merchantScope', 'reference'].map(name => query(name, string)),
    query('status', choices(Object.values(SubscriptionOrderStatus))), query('deliveryState', choices(Object.values(PaymentReceiptDeliveryState))),
    query('holdReason', choices(Object.values(PaymentReceiptHoldReason))), query('refundStatus', choices(['none', 'confirmed'])),
    query('paidUndelivered', boolQuery), query('from', date), query('to', date),
  ]),
  '/admin/finance/orders/{id}': get('Inspect financial order', object({ ...view.properties, attempts: paged(attempt),
    receipts: paged(receipt), periods: paged(period), conflicts: paged(conflict), refunds: paged(refund), refundEvidence: paged(refundEvidence),
    actions: paged(action) }), [pathId()]),
  '/admin/finance/orders/{id}/attempts': get('List order attempts', paged(attempt), [pathId(), ...pageParams]),
  '/admin/finance/orders/{id}/receipts': get('List order receipts', paged(receipt), [pathId(), ...pageParams]),
  '/admin/finance/orders/{id}/periods': get('List order periods', paged(period), [pathId(), ...pageParams]),
  '/admin/finance/orders/{id}/refunds': get('List independently confirmed full refunds', paged(refund), [pathId(), ...pageParams]),
  '/admin/finance/orders/{id}/refund-evidence': get('List conflicting refund evidence', paged(refundEvidence), [pathId(), ...pageParams]),
  '/admin/finance/orders/{id}/actions': get('List financial order actions', paged(action), [pathId(), ...pageParams]),
  '/admin/finance/orders/{id}/delivery-approvals': mutation('Approve held delivery', { receiptId: id }, ['receiptId'], object({
    actionId: id, outcome: string, periodId: id, previousHoldReason: nullable(string),
    startsAt: date, endsAt: date, approvedAt: date,
  })),
  '/admin/finance/orders/{id}/delivery-declines': mutation('Decline held delivery', { receiptId: id }, ['receiptId'], object({
    actionId: id, outcome: string, previousHoldReason: nullable(string),
  })),
  '/admin/finance/receipt-conflicts': get('List receipt conflicts', paged(conflict), [...pageParams, query('open', boolQuery), query('orderId', id)]),
  '/admin/finance/receipt-conflicts/{id}/resolutions': mutation('Record conflict resolution',
    { outcome: choices(Object.values(FinancialConflictResolution)) }, ['outcome'], object({ outcome: string, resolved: bool, actionId: id })),
  '/admin/finance/receipt-conflicts/{id}': get('Inspect receipt conflict', conflict, [pathId()]),
};
