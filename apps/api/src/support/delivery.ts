import type { SupportDeliveryChannel, SupportDeliveryStatus } from '../generated/prisma/client.ts';
import type { Database } from '../user-auth/service.ts';

interface SupportReply {
  messageId: string;
  ticketId: string;
  body: string;
  signal: AbortSignal;
}

export interface SupportReplySenders {
  // Resolve only after the provider confirms acceptance.
  email?: { send(reply: SupportReply & { email: string }): Promise<void> };
  sms?: { send(reply: SupportReply & { mobile: string }): Promise<void> };
}

type Delivery = { channel: SupportDeliveryChannel; status: SupportDeliveryStatus };

async function sendWithDeadline(send: (signal: AbortSignal) => Promise<void>) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('Support reply delivery timed out.'));
        }, 5000);
      }),
      send(controller.signal),
    ]);
    return 'SENT' as const;
  } catch {
    return 'FAILED' as const;
  } finally {
    clearTimeout(timer);
  }
}

async function dispatch(db: Database, senders: SupportReplySenders | undefined,
  channel: SupportDeliveryChannel, message: { id: string; body: string }, ticketId: string,
): Promise<SupportDeliveryStatus> {
  if ((channel === 'email' && !senders?.email) || (channel === 'sms' && !senders?.sms)) return 'UNAVAILABLE';
  const ticket = await db.supportConversation.findUnique({ where: { id: ticketId }, select: {
    owner: { select: { deleted_at: true, verified_email_key: true, mobile_key: true } },
  } });
  if (!ticket || ticket.owner.deleted_at) return 'INELIGIBLE';

  const reply = { messageId: message.id, ticketId, body: message.body };
  if (channel === 'email') {
    const email = ticket.owner.verified_email_key;
    const sender = senders?.email;
    if (!email || !sender) return 'INELIGIBLE';
    return sendWithDeadline(signal => sender.send({ ...reply, email, signal }));
  }
  const mobile = ticket.owner.mobile_key;
  const sender = senders?.sms;
  if (!mobile || !sender) return 'INELIGIBLE';
  return sendWithDeadline(signal => sender.send({ ...reply, mobile, signal }));
}

export async function deliverSupportReply(db: Database, senders: SupportReplySenders | undefined,
  channel: SupportDeliveryChannel, message: { id: string; body: string }, ticketId: string,
): Promise<Delivery> {
  // The admin reply has already committed. Delivery and its acknowledgement
  // may fail independently without changing the internal message.
  try {
    const status = await dispatch(db, senders, channel, message, ticketId);
    const updated = await db.supportMessage.updateMany({
      where: { id: message.id, delivery_status: 'PENDING' }, data: { delivery_status: status },
    });
    if (updated.count === 1) return { channel, status };
  } catch {
    // Preserve PENDING as an unconfirmed outcome if no result can be recorded.
  }
  return { channel, status: 'PENDING' };
}
