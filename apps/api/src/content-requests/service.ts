import { randomUUID } from 'node:crypto';
import type { Transaction } from '../user-auth/service.js';
import type { contentRequestInput } from './input.js';

export async function submitContentRequest(tx: Transaction, accountId: string, input: ReturnType<typeof contentRequestInput>) {
  // The partial unique index arbitrates group creation. The conflict update
  // locks the pending row until the receipt is committed, including on retries.
  // If finalization wins, PostgreSQL rechecks the index and uses a pending row.
  const [group] = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "ContentRequestGroup" (id, normalized_title, kind, year)
    VALUES (${randomUUID()}::uuid, ${input.normalizedTitle}, ${input.kind}::"ContentRequestKind", ${input.year}::smallint)
    ON CONFLICT (normalized_title, kind, year) WHERE status = 'pending'
    DO UPDATE SET normalized_title = EXCLUDED.normalized_title
    RETURNING id
  `;
  const key = { group_id: group.id, account_id: accountId };
  const existing = await tx.contentRequest.findUnique({ where: { group_id_account_id: key }, select: { id: true } });
  if (existing) return { receipt: existing, created: false };

  const receipt = await tx.contentRequest.create({
    data: { id: randomUUID(), ...key, title: input.title, description: input.description },
    select: { id: true },
  });
  return { receipt, created: true };
}
