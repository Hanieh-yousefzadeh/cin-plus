import { randomUUID } from 'node:crypto';
import type { Database, Transaction } from '../user-auth/service.ts';
import { missing } from '../catalog/service.ts';
import { lockPlayable, lockQueue } from './locking.ts';
import { enqueue, mediaConflict } from './uploads.ts';

export type Lease = { id: string; lease_token: string };

async function notify(tx: Transaction, id: string, kind: 'processing_succeeded' | 'processing_failed') {
  const admin = await tx.adminAccount.findFirst({ select: { id: true } });
  if (admin) await tx.adminNotification.create({
    data: { id: randomUUID(), admin_id: admin.id, job_id: id, event_key: id + ':' + kind, kind },
  });
}

export async function claimJob(db: Database, capacity: number, leaseMs: number) {
  return db.$transaction(async tx => {
    await lockQueue(tx);
    const expired = await tx.$queryRaw<{ id: string }[]>`
      UPDATE "ProcessingJob" SET status = 'failed', failure_code = 'worker_lost',
        lease_token = NULL, lease_until = NULL, finished_at = clock_timestamp()
      WHERE status = 'running' AND lease_until <= clock_timestamp() RETURNING id`;
    for (const job of expired) await notify(tx, job.id, 'processing_failed');
    const [reserved] = await tx.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) AS count FROM "ProcessingJob"
      WHERE status = 'running' OR (status = 'cancelled' AND lease_until > clock_timestamp())`;
    if (reserved.count >= BigInt(capacity)) return null;
    const token = randomUUID();
    const [job] = await tx.$queryRaw<Lease[]>`
      UPDATE "ProcessingJob" SET status = 'running', started_at = clock_timestamp(), lease_token = ${token}::uuid,
        lease_until = clock_timestamp() + ${leaseMs}::integer * interval '1 millisecond'
      WHERE id = (SELECT id FROM "ProcessingJob" WHERE status = 'queued' ORDER BY queue_number LIMIT 1 FOR UPDATE)
      RETURNING id, lease_token`;
    return job ?? null;
  });
}

export async function extendLease(db: Database, lease: Lease, ms: number) {
  return (await db.$executeRaw`
    UPDATE "ProcessingJob" SET lease_until = clock_timestamp() + ${ms}::integer * interval '1 millisecond'
    WHERE id = ${lease.id}::uuid AND status = 'running' AND lease_token = ${lease.lease_token}::uuid
      AND lease_until > clock_timestamp()`) === 1;
}

export async function finishJob(db: Database, lease: Lease, apply?: (tx: Transaction) => Promise<void>, playable?: string, planning = false, reserveQueue = planning) {
  return db.$transaction(async tx => {
    if (playable) await lockPlayable(tx, playable);
    if (reserveQueue) await lockQueue(tx);
    const status = apply ? 'succeeded' : 'failed';
    const failure = apply ? null : 'processing_failed';
    const changed = await tx.$executeRaw`
      UPDATE "ProcessingJob" SET status = ${status}, finished_at = clock_timestamp(), failure_code = ${failure},
        lease_token = NULL, lease_until = NULL
      WHERE id = ${lease.id}::uuid AND status = 'running' AND lease_token = ${lease.lease_token}::uuid
        AND lease_until > clock_timestamp()`;
    if (!changed) return false;
    if (apply) await apply(tx);
    if (!planning) await notify(tx, lease.id, apply ? 'processing_succeeded' : 'processing_failed');
    return true;
  });
}

async function itemJob(tx: Transaction, playable: string, id: string) {
  await lockPlayable(tx, playable);
  const job = await tx.processingJob.findFirst({ where: { id, release: { playable_id: playable } }, include: { release: true } });
  if (!job) missing();
  return job;
}

export async function cancelJob(tx: Transaction, playable: string, id: string) {
  await itemJob(tx, playable, id);
  const changed = await tx.processingJob.updateMany({ where: { id, status: { in: ['queued', 'running'] } },
    data: { status: 'cancelled', finished_at: new Date() } });
  if (!changed.count) throw mediaConflict();
}

export async function releaseCancelledLease(db: Database, lease: Lease) {
  await db.processingJob.updateMany({ where: { id: lease.id, status: 'cancelled', lease_token: lease.lease_token },
    data: { lease_token: null, lease_until: null } });
}

export async function retryJob(tx: Transaction, playable: string, id: string) {
  const job = await itemJob(tx, playable, id);
  if (!['cancelled', 'failed'].includes(job.status) || job.release.status === 'superseded') throw mediaConflict();
  const previous = await tx.processingJob.findUnique({ where: { predecessor_id: id }, select: { id: true } });
  if (previous) return previous;
  const queued = await enqueue(tx, job.release_id, job.source_id, job.scope, job.resolution ?? undefined, id);
  return { id: queued.id };
}
