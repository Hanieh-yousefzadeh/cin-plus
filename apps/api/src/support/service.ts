import { createHash, randomUUID } from 'node:crypto';
import { CatalogError } from '../catalog/input.js';
import type { SupportDeliveryChannel } from '../generated/prisma/client.js';
import type { Transaction } from '../user-auth/service.js';
import type { favoritePage } from '../interactions/input.js';

import { attachmentSummary, checkAttachmentPolicy, type AttachmentInput } from './attachments.js';

const ticketSummary = { id: true, status: true, created_at: true, closed_at: true } as const;
const requester = { username_key: true, deleted_at: true } as const;
const messageSummary = { id: true, body: true, created_at: true, sender_admin_id: true, attachments: { select: attachmentSummary, orderBy: { id: 'asc' } } } as const;
type SelectedRequester = { username_key: string; deleted_at: Date | null };
type Sender = { user: string; admin?: never } | { user?: never; admin: string };

function missing(): never {
  throw new CatalogError(404, 'Support ticket not found.');
}

function mask(account: SelectedRequester) {
  return account.deleted_at ? { label: 'حساب حذف‌شده' } : { username: account.username_key };
}

function projectMessage<T extends { sender_admin_id: string | null }>({ sender_admin_id, ...message }: T) {
  return { ...message, sender: sender_admin_id ? 'admin' : 'user' };
}

async function uniqueOpen<T>(action: () => Promise<T>) {
  try { return await action(); }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'P2002') {
      throw new CatalogError(409, 'An open support ticket already exists.');
    }
    throw error;
  }
}

export async function createTicket(tx: Transaction, owner: string, body: string, files: AttachmentInput[] = []) {
  const ticket = await uniqueOpen(() => tx.supportConversation.create({
    data: { id: randomUUID(), owner_user_id: owner }, select: ticketSummary,
  }));
  const message = await storeMessage(tx, ticket.id, { user: owner }, body, files);
  return { ...ticket, message };
}

export async function lockTicket(tx: Transaction, ticketId: string, owner?: string) {
  const [ticket] = await tx.$queryRaw<{ id: string; status: 'OPEN' | 'CLOSED'; owner_user_id: string }[]>`
    SELECT id, status, owner_user_id FROM "SupportConversation" WHERE id = ${ticketId}::uuid
      AND (${owner ?? null}::uuid IS NULL OR owner_user_id = ${owner ?? null}::uuid) FOR UPDATE
  `;
  if (!ticket) missing();
  return ticket;
}

type Submission = {
  sender: Sender;
  body: string;
  files: AttachmentInput[];
  channel?: SupportDeliveryChannel;
  key: string;
  digest: string;
};

export function messageSubmission(sender: Sender, key: string, body: string, files: AttachmentInput[], channel?: SupportDeliveryChannel): Submission {
  const payload = [body, channel ?? null, files.map(file => [file.format, file.size_bytes, file.digest])];
  return { sender, key, body, files, channel, digest: createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
}

async function getMessageReplay(tx: Transaction, ticketId: string, submission: Submission) {
  const { sender, key, digest } = submission;
  const original = await tx.supportMessage.findFirst({
    where: { conversation_id: ticketId, sender_user_id: sender.user ?? null, sender_admin_id: sender.admin ?? null,
      idempotency_key: key },
    select: { ...messageSummary, payload_digest: true, delivery_status: true },
  });
  if (!original) return;
  const { payload_digest, delivery_status, ...message } = original;
  if (payload_digest !== digest) throw new CatalogError(409, 'Idempotency-Key was already used with a different support message.');
  return { created: false, message: projectMessage(message), deliveryStatus: delivery_status };
}

async function checkSubmission(tx: Transaction, ticketId: string, submission: Submission) {
  const ticket = await lockTicket(tx, ticketId, submission.sender.user);
  const replay = await getMessageReplay(tx, ticketId, submission);
  if (replay) return replay;
  if (ticket.status === 'CLOSED') throw new CatalogError(409, 'Support ticket is closed.');
}

export async function prepareMessageUpload(tx: Transaction, ticketId: string, submission: Submission) {
  const replay = await checkSubmission(tx, ticketId, submission);
  if (replay) return replay;
  await checkAttachmentPolicy(tx, submission.files);
}

export async function sendMessage(tx: Transaction, ticketId: string, submission: Submission) {
  const replay = await checkSubmission(tx, ticketId, submission);
  if (replay) return replay;
  const { sender, body, files, channel, key, digest } = submission;
  const message = await storeMessage(tx, ticketId, sender, body, files, { channel, key, digest });
  return { created: true, message, deliveryStatus: null };
}

async function storeMessage(tx: Transaction, ticketId: string, sender: Sender, body: string, files: AttachmentInput[],
  request?: Pick<Submission, 'channel' | 'key' | 'digest'>,
) {
  await checkAttachmentPolicy(tx, files);
  const attachmentRows = files.map(({ digest: _digest, ...file }) => file);
  const row = await tx.supportMessage.create({
    data: { id: randomUUID(), conversation_id: ticketId, sender_user_id: sender.user,
      sender_admin_id: sender.admin, body, external_channel: request?.channel, delivery_status: request?.channel ? 'PENDING' : undefined,
      idempotency_key: request?.key, payload_digest: request?.digest,
      attachments: files.length ? { createMany: { data: attachmentRows } } : undefined },
    select: messageSummary,
  });
  return projectMessage(row);
}

export async function closeTicket(tx: Transaction, id: string) {
  const ticket = await lockTicket(tx, id);
  if (ticket.status === 'CLOSED') throw new CatalogError(409, 'Support ticket is already closed.');
  await tx.$executeRaw`
    UPDATE "SupportConversation" SET status = 'CLOSED', closed_at = clock_timestamp() WHERE id = ${id}::uuid
  `;
}

export async function reopenTicket(tx: Transaction, id: string, owner: string) {
  const ticket = await lockTicket(tx, id, owner);
  if (ticket.status === 'OPEN') throw new CatalogError(409, 'Support ticket is already open.');
  await uniqueOpen(() => tx.supportConversation.update({ where: { id }, data: { status: 'OPEN', closed_at: null } }));
}

type Page = ReturnType<typeof favoritePage>;

function pageResult<T extends { id: string }>(rows: T[], limit: number) {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? items[limit - 1].id : null };
}

export async function readTicket(tx: Transaction, id: string, owner?: string) {
  const ticket = await tx.supportConversation.findFirst({
    where: { id, owner_user_id: owner }, select: {
      ...ticketSummary, owner: owner === undefined ? { select: requester } : false,
    },
  });
  if (!ticket) missing();
  const { owner: account, ...result } = ticket;
  return account ? { ...result, requester: mask(account) } : result;
}

export async function listTickets(tx: Transaction, { limit, after }: Page, owner?: string) {
  const where = { owner_user_id: owner };
  if (after && !await tx.supportConversation.findFirst({ where: { ...where, id: after }, select: { id: true } })) missing();
  const rows = await tx.supportConversation.findMany({
    where, cursor: after ? { id: after } : undefined, skip: after ? 1 : 0, take: limit + 1,
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    select: { ...ticketSummary, owner: owner === undefined ? { select: requester } : false },
  });
  return pageResult(rows.map(({ owner: account, ...ticket }) =>
    account ? { ...ticket, requester: mask(account) } : ticket), limit);
}

export async function listMessages(tx: Transaction, ticketId: string, { limit, after }: Page, owner?: string) {
  await readTicket(tx, ticketId, owner);
  const where = { conversation_id: ticketId };
  if (after && !await tx.supportMessage.findFirst({ where: { ...where, id: after }, select: { id: true } })) missing();
  const rows = await tx.supportMessage.findMany({
    where, cursor: after ? { id: after } : undefined, skip: after ? 1 : 0, take: limit + 1,
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    select: { ...messageSummary, external_channel: owner === undefined, delivery_status: owner === undefined },
  });
  return pageResult(rows.map(({ external_channel, delivery_status, ...row }) => {
    const message = projectMessage(row);
    if (owner !== undefined) return message;
    return { ...message, delivery: external_channel ? { channel: external_channel, status: delivery_status } : null };
  }), limit);
}
