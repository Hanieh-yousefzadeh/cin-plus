import { fields, invalid, text, uuid } from '../catalog/input.ts';
import { PaymentReceiptDeliveryState, PaymentReceiptHoldReason, SubscriptionOrderStatus } from '../generated/prisma/enums.ts';

export function optionalId(value: unknown) {
  return value === undefined ? undefined : uuid(value);
}

export function option<T extends string>(value: unknown, values: readonly T[]): T | undefined {
  if (value === undefined) return;
  const matched = values.find(candidate => candidate === value);
  if (matched === undefined) invalid();
  return matched;
}

export const pageKeys = ['limit', 'cursor'] as const;

export function page(input: Record<string, unknown>) {
  const { limit = '25', cursor } = input;
  if (typeof limit !== 'string' || !/^[1-9]\d?$|^100$/.test(limit)) invalid();
  const id = optionalId(cursor);
  return { take: Number(limit) + 1, ...(id ? { cursor: { id }, skip: 1 } : {}) };
}

function time(value: unknown) {
  if (value === undefined) return;
  const input = text(value, 40);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(input)) invalid();
  const date = new Date(input);
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 19) !== input.slice(0, 19)) invalid();
  return date;
}

export const orderFilters = [
  'orderId', 'userId', 'attemptId', 'provider', 'merchantScope', 'reference', 'planId',
  'status', 'deliveryState', 'holdReason', 'refundStatus', 'paidUndelivered', 'from', 'to',
] as const;

export function orderQuery(value: unknown) {
  const input = fields(value, [...orderFilters, ...pageKeys, 'page']);
  const requested = input.page;
  if (requested !== undefined && (typeof requested !== 'string' || !/^[1-9]\d{0,8}$/.test(requested) || input.cursor !== undefined)) invalid();
  const from = time(input.from);
  const to = time(input.to);
  if (from && to && from >= to) invalid();
  const optionalText = (value: unknown) => value === undefined ? undefined : text(value, 512);
  return {
    page: page(input), ...(requested !== undefined ? { requestedPage: Number(requested) } : {}),
    orderId: optionalId(input.orderId), userId: optionalId(input.userId),
    attemptId: optionalId(input.attemptId), planId: optionalId(input.planId),
    provider: optionalText(input.provider), merchantScope: optionalText(input.merchantScope), reference: optionalText(input.reference),
    status: option(input.status, Object.values(SubscriptionOrderStatus)),
    deliveryState: option(input.deliveryState, Object.values(PaymentReceiptDeliveryState)),
    holdReason: option(input.holdReason, Object.values(PaymentReceiptHoldReason)),
    refundStatus: option(input.refundStatus, ['none', 'confirmed'] as const),
    paidUndelivered: option(input.paidUndelivered, ['true', 'false'] as const), from, to,
  };
}

export function actionInput(value: unknown, required: 'receiptId' | 'outcome') {
  const { reason, ticketId, ...target } = fields(value, [required, 'reason', 'ticketId']);
  return { target, reason: reason === undefined ? undefined : text(reason, 1000), ticketId: optionalId(ticketId) };
}
