import { createHash, randomUUID } from 'node:crypto';
import type { AdminSession } from '../admin-auth/service.js';
import { CatalogError } from '../catalog/input.js';
import { catalogWrite } from '../catalog/service.js';
import type { FinancialActionOperation, FinancialConflictResolution, Prisma } from '../generated/prisma/client.js';
import type { Database, Transaction } from '../user-auth/service.js';

type Target = { orderId: string; userId: string; conflictId?: string };
type ActionRequest = {
  operation: FinancialActionOperation;
  targetId: string;
  reason?: string;
  ticketId?: string;
  key: string;
  command: string;
};
type Outcome = { result: Prisma.InputJsonObject; periodId?: string };

export function performAction(
  db: Database, admin: AdminSession, request: ActionRequest,
  locate: (tx: Transaction) => Promise<Target>, execute: (tx: Transaction, target: Target) => Promise<Outcome>,
) {
  return catalogWrite(db, admin, async tx => {
    const digest = createHash('sha256').update(JSON.stringify([
      request.operation, request.targetId, request.command, request.reason ?? null, request.ticketId ?? null,
    ])).digest();
    // Dedicated admin-key namespace. Lock before any order, receipt or conflict locks.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance:' + admin.admin_id + ':' + request.key}, 0))`;
    const previous = await tx.financialAdminAction.findUnique({ where: {
      admin_id_request_key: { admin_id: admin.admin_id, request_key: request.key },
    } });
    if (previous) {
      if (!digest.equals(previous.request_digest)) throw new CatalogError(409, 'Idempotency-Key was already used for another financial action.');
      return { status: previous.http_status, body: previous.result };
    }

    const target = await locate(tx);
    const ticket = request.ticketId ? await tx.supportConversation.findFirst({
      where: { id: request.ticketId, owner_user_id: target.userId }, select: { id: true },
    }) : undefined;
    const id = randomUUID();
    let status = 200;
    let outcome: Outcome;
    try {
      if (request.ticketId && !ticket) throw new CatalogError(409, 'Support ticket does not belong to this order owner.');
      outcome = await execute(tx, target);
    } catch (error) {
      if (!(error instanceof CatalogError) || error.status !== 409) throw error;
      status = 409;
      outcome = { result: { error: error.message } };
    }
    const body = { ...outcome.result, actionId: id };
    await tx.financialAdminAction.create({ data: {
      id, admin_id: admin.admin_id, operation: request.operation, order_id: target.orderId, target_id: request.targetId,
      conflict_id: target.conflictId, period_id: outcome.periodId, ticket_id: ticket?.id, reason: request.reason,
      result: body, http_status: status, request_key: request.key, request_digest: digest,
    } });
    return { status, body };
  });
}

export function resolveConflict(
  db: Database, admin: AdminSession, id: string, outcome: FinancialConflictResolution,
  metadata: Pick<ActionRequest, 'reason' | 'ticketId' | 'key'>,
) {
  return performAction(db, admin, { ...metadata, operation: 'resolve_conflict', targetId: id, command: outcome },
    async tx => {
      const conflict = await tx.paymentReceiptConflict.findUnique({ where: { id }, select: {
        observed_order_id: true, observedAttempt: { select: { order: { select: { user_id: true } } } },
      } });
      if (!conflict) throw new CatalogError(404, 'Financial record not found.');
      return { orderId: conflict.observed_order_id, userId: conflict.observedAttempt.order.user_id, conflictId: id };
    }, async tx => {
      const [conflict] = await tx.$queryRaw<{ resolved_at: Date | null; resolution: FinancialConflictResolution | null }[]>`
        SELECT resolved_at, resolution FROM "PaymentReceiptConflict" WHERE id = ${id}::uuid FOR UPDATE
      `;
      if (conflict.resolved_at || conflict.resolution === outcome) {
        throw new CatalogError(409, 'Conflict already has this outcome or is closed.');
      }
      const followUp = outcome === 'external_follow_up_required';
      await tx.$executeRaw`
        UPDATE "PaymentReceiptConflict"
        SET resolution = ${outcome}::"FinancialConflictResolution", resolved_at = CASE WHEN ${followUp} THEN NULL ELSE clock_timestamp() END
        WHERE id = ${id}::uuid
      `;
      return { result: { outcome, resolved: !followUp } };
    });
}
