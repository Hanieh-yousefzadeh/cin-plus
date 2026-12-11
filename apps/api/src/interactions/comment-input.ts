import { fields, invalid, text, uuid } from '../catalog/input.ts';

export const commentBodyLimit = 2000;
export const commentPageSize = 5;

export function commentInput(value: unknown) {
  const input = fields(value, ['body', 'parentId']);
  return { body: text(input.body, commentBodyLimit), parentId: input.parentId === undefined ? undefined : uuid(input.parentId) };
}

export function moderationDecision(value: unknown) {
  const { status } = fields(value, ['status']);
  if (status !== 'approved' && status !== 'rejected') invalid();
  return status;
}

export function commentCursor(query: unknown) {
  const { after } = fields(query, ['after']);
  if (after === undefined) return;
  if (typeof after !== 'string' || after.length !== 61) invalid();
  const [timestamp, id] = after.split('~');
  const time = new Date(timestamp);
  if (!Number.isFinite(time.valueOf()) || time.toISOString() !== timestamp) invalid();
  return { created_at: time, id: uuid(id) };
}
