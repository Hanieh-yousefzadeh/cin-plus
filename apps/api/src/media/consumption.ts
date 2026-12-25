import { randomUUID } from 'node:crypto';
import type { Database, Transaction } from '../user-auth/service.ts';
import { CatalogError } from '../catalog/input.ts';
import type { DeliveryTarget } from './delivery-access.ts';

type Range = [number, number];
type Evidence = {
  master?: boolean; variants?: string[]; duration?: number;
  delivered?: Range[]; progress?: Range[]; sample?: { position: number; at: number };
};
type Session = {
  expected: bigint; transferred: boolean; acknowledged: boolean; credited: boolean;
  evidence: Evidence; now: number;
};

function union(ranges: Range[], interval: Range): Range[] {
  const merged: Range[] = [];
  for (const [start, end] of [...ranges, interval].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && last[1] >= start) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

export function qualifiesWatch(expectedMs: number, playedMs: number, observedMs: number) {
  return Number.isSafeInteger(expectedMs) && expectedMs > 0 && Number.isSafeInteger(playedMs)
    && playedMs >= expectedMs * 0.8 && playedMs <= expectedMs * 1.05
    && observedMs >= expectedMs * 0.8;
}

function observed(evidence: Evidence) {
  if (!evidence.master || !evidence.variants?.length || !evidence.duration) return 0;
  let coverage = 0;
  const delivered = evidence.delivered ?? [];
  let index = 0;
  for (const [start, end] of evidence.progress ?? []) {
    while (index < delivered.length && delivered[index][1] <= start) index++;
    for (let cursor = index; cursor < delivered.length && delivered[cursor][0] < end; cursor++) {
      const [from, to] = delivered[cursor];
      coverage += Math.max(0, Math.min(end, to, evidence.duration) - Math.max(start, from));
    }
  }
  return coverage;
}

export async function beginConsumption(db: Database, account: string, media: DeliveryTarget,
  kind: 'watch' | 'download', expected: bigint) {
  const id = randomUUID();
  await db.$executeRaw`DELETE FROM "ConsumptionSession" WHERE started_at < now() - interval '24 hours'`;
  await db.$executeRaw`INSERT INTO "ConsumptionSession" (id, account_id, item_id, release_id, kind, expected)
    VALUES (${id}::uuid, ${account}::uuid, ${media.itemId}::uuid, ${media.releaseId}::uuid, ${kind}, ${expected})`;
  return id;
}

async function lock(tx: Transaction, account: string, media: DeliveryTarget, kind: string, id: string) {
  const [session] = await tx.$queryRaw<Session[]>`
    SELECT expected, transferred, acknowledged, credited, evidence,
      (extract(epoch FROM clock_timestamp()) * 1000)::float8 AS now
    FROM "ConsumptionSession" WHERE id = ${id}::uuid AND account_id = ${account}::uuid
      AND item_id = ${media.itemId}::uuid AND release_id = ${media.releaseId}::uuid AND kind = ${kind}
      AND started_at >= now() - interval '24 hours' FOR UPDATE`;
  return session;
}

type WatchEvent = { type: 'master' } | { type: 'variant'; key: string; duration: number }
  | { type: 'segment'; key: string; range: Range } | { type: 'progress'; position: number };

export async function recordWatch(db: Database, account: string, media: DeliveryTarget, id: string, event: WatchEvent) {
  await db.$transaction(async tx => {
    const session = await lock(tx, account, media, 'watch', id);
    if (!session || session.credited) return;
    const evidence = session.evidence;
    if (event.type === 'master') evidence.master = true;
    if (event.type === 'variant' && evidence.master) {
      evidence.variants = [...new Set([...(evidence.variants ?? []), event.key])];
      evidence.duration ??= event.duration;
    }
    if (event.type === 'segment' && evidence.variants?.includes(event.key)) {
      evidence.delivered = union(evidence.delivered ?? [], event.range);
    }
    if (event.type === 'progress' && evidence.duration) {
      const previous = evidence.sample;
      if (event.position > evidence.duration + 1000) return;
      if (previous) {
        const elapsed = session.now - previous.at;
        if (elapsed < 1000) return;
        const advance = event.position - previous.position;
        if (elapsed <= 20000 && advance > 0 && advance <= elapsed + 500) {
          for (const [from, to] of evidence.delivered ?? []) {
            const start = Math.max(from, previous.position);
            const end = Math.min(to, event.position);
            if (start < end) evidence.progress = union(evidence.progress ?? [], [start, end]);
          }
        }
      }
      evidence.sample = { position: event.position, at: session.now };
    }
    await tx.$executeRaw`UPDATE "ConsumptionSession" SET evidence = ${JSON.stringify(evidence)}::jsonb WHERE id = ${id}::uuid`;
  });
}

async function credit(tx: Transaction, account: string, media: DeliveryTarget, kind: string, id: string) {
  await tx.$executeRaw`INSERT INTO "CatalogConsumption" (item_id, account_id, kind, day)
    SELECT COALESCE(s.series_id, p.catalog_item_id), ${account}::uuid, ${kind}, (now() AT TIME ZONE 'UTC')::date
    FROM "PlayableItem" p LEFT JOIN "Season" s ON s.id = p.season_id
    WHERE p.catalog_item_id = ${media.itemId}::uuid
    ON CONFLICT (item_id, account_id, kind, day) DO UPDATE SET completed_at = EXCLUDED.completed_at`;
  await tx.$executeRaw`UPDATE "ConsumptionSession" SET credited = true WHERE id = ${id}::uuid`;
}

export async function finishConsumption(db: Database, account: string, media: DeliveryTarget,
  kind: 'watch' | 'download', id: string, amount: bigint) {
  return db.$transaction(async tx => {
    const session = await lock(tx, account, media, kind, id);
    if (!session || (kind === 'download' && amount !== session.expected)) {
      throw new CatalogError(409, 'Invalid or expired consumption receipt.');
    }
    if (session.credited) return true;
    if (kind === 'download' && !session.transferred) {
      await tx.$executeRaw`UPDATE "ConsumptionSession" SET acknowledged = true WHERE id = ${id}::uuid`;
      return false;
    }
    if (kind === 'watch' && !qualifiesWatch(session.evidence.duration ?? 0, Number(amount), observed(session.evidence))) {
      throw new CatalogError(409, 'Playback completion could not be verified.');
    }
    await credit(tx, account, media, kind, id);
    return true;
  });
}

export async function finishTransfer(db: Database, account: string, media: DeliveryTarget, id: string) {
  await db.$transaction(async tx => {
    const session = await lock(tx, account, media, 'download', id);
    if (!session || session.credited) return;
    await tx.$executeRaw`UPDATE "ConsumptionSession" SET transferred = true WHERE id = ${id}::uuid`;
    if (session.acknowledged) await credit(tx, account, media, 'download', id);
  });
}
