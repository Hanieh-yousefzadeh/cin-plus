import { isVideoResolution } from './capabilities.ts';
import { posix } from 'node:path';
import { missing } from '../catalog/service.ts';
import type { Database, Transaction } from '../user-auth/service.ts';
import { lockPlayable, lockQueue } from './locking.ts';
import { stagedPartTimeoutMs, type MediaStorage } from './storage.ts';
import { lockUpload, positiveEnv } from './uploads.ts';

const idKey = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

async function bytesOnDisk(storage: MediaStorage, key: string): Promise<bigint> {
  const entry = await storage.inspect(key);
  if (!entry) return 0n;
  if (!entry.directory) return entry.bytes;
  let total = 0n;
  for (const child of await storage.list(key)) {
    if (/^[0-9a-z_.-]+$/.test(child) && child !== '.' && child !== '..') total += await bytesOnDisk(storage, key + '/' + child);
  }
  return total;
}

export async function storageUsage(db: Database, storage: MediaStorage, playable?: string) {
  if (!playable) {
    return (await bytesOnDisk(storage, 'uploads') + await bytesOnDisk(storage, 'sources')
      + await bytesOnDisk(storage, 'outputs') + await bytesOnDisk(storage, 'assets') + await bytesOnDisk(storage, 'support')).toString();
  }
  if (!await db.playableItem.findUnique({ where: { catalog_item_id: playable }, select: { kind: true } })) missing();
  const uploads = await db.uploadSession.findMany({ where: { playable_id: playable }, select: { id: true } });
  const releases = await db.mediaRelease.findMany({ where: { playable_id: playable }, select: { id: true } });
  let total = await bytesOnDisk(storage, 'assets/items/' + playable) + await bytesOnDisk(storage, 'assets/trailers/' + playable);
  for (const upload of uploads) total += await bytesOnDisk(storage, 'uploads/' + upload.id) + await bytesOnDisk(storage, 'sources/' + upload.id);
  for (const release of releases) total += await bytesOnDisk(storage, 'outputs/' + release.id);
  return total.toString();
}

export async function listEditions(db: Database, playable: string) {
  if (!await db.playableItem.findUnique({ where: { catalog_item_id: playable }, select: { kind: true } })) missing();
  const editions = await db.videoEdition.findMany({ where: { playable_id: playable }, orderBy: { edition_kind: 'asc' },
    include: { active: { include: { qualities: { orderBy: { resolution: 'asc' } }, source: true } } } });
  const latest = await db.mediaRelease.findMany({ where: { playable_id: playable, status: 'preparing' },
    distinct: ['edition_id'], orderBy: [{ created_at: 'desc' }, { id: 'desc' }], select: { id: true, edition_id: true } });
  const releaseIds = editions.flatMap(edition => {
    const pending = latest.find(release => release.edition_id === edition.id);
    return [edition.active_release_id, pending?.id].filter((id): id is string => typeof id === 'string');
  });
  const jobs = await db.processingJob.findMany({
    where: { release_id: { in: releaseIds }, OR: [
      { status: { in: ['queued', 'running'] } },
      { status: { in: ['failed', 'cancelled'] }, retry: { is: null } },
    ] },
    orderBy: { queue_number: 'asc' },
    select: { id: true, status: true, release: { select: { edition_id: true } } },
  });
  return editions.map(edition => {
    const controls = jobs.filter(job => job.release.edition_id === edition.id);
    return { id: edition.id, kind: edition.edition_kind,
      sourceId: edition.active?.source_id ?? null, durationMs: edition.active?.source.duration_ms?.toString() ?? null,
      qualities: edition.active?.qualities.map(row => ({ resolution: row.resolution,
        enabled: row.enabled, hlsStatus: row.hls_status, downloadStatus: row.download_status })) ?? [],
      cancelJobIds: controls.filter(job => job.status === 'queued' || job.status === 'running').map(job => job.id),
      retryJobIds: controls.filter(job => job.status === 'failed' || job.status === 'cancelled').map(job => job.id),
    };
  });
}

export async function cleanupTemporary(db: Database, storage: MediaStorage, retentionMs: number) {
  const cutoff = Date.now() - retentionMs;
  const assemblyGrace = positiveEnv('MEDIA_ASSEMBLY_TIMEOUT_MS', 300_000, 2_147_483_647);
  let failures = 0;
  const clean = async (operation: () => Promise<unknown>) => {
    try { await operation(); } catch { failures++; }
  };
  const remove = (key: string) => clean(() => storage.remove(key));
  for (const id of await storage.list('uploads/assets')) await clean(async () => {
    if (!idKey.test(id)) return;
    const key = 'uploads/assets/' + id;
    const entry = await storage.inspect(key);
    if (entry && entry.modified < Math.min(cutoff, Date.now() - stagedPartTimeoutMs - 60_000)) {
      await storage.remove(key);
    }
  });
  const sessions = await db.uploadSession.findMany({ where: {
    OR: [{ status: 'open', expires_at: { lte: new Date() } }, { status: { in: ['expired', 'completed'] } }],
  }, select: { id: true, playable_id: true } });
  for (const row of sessions) await clean(async () => {
    const retired = await db.$transaction(async tx => {
      const upload = await lockUpload(tx, row.playable_id, row.id);
      if (upload.status === 'open') {
        if (upload.expires_at > new Date()) return null;
        await tx.uploadSession.update({ where: { id: upload.id }, data: { status: 'expired' } });
      }
      await tx.uploadPart.deleteMany({ where: { upload_id: upload.id } });
      return { chunks: upload.parts.map(part => part.storage_part_ref), discardSource: upload.status !== 'completed' && !upload.source };
    });
    if (!retired) return;
    for (const key of retired.chunks) await remove(key);
    const upload = 'uploads/' + row.id;
    for (const file of await storage.list(upload)) await clean(async () => {
      if (!idKey.test(file)) return;
      const key = upload + '/' + file;
      const info = await storage.inspect(key);
      // A PUT may still be streaming a private staging file when the session closes.
      if (info && info.modified < Math.min(cutoff, Date.now() - stagedPartTimeoutMs - 1000)) await storage.remove(key);
    });
    await clean(() => storage.removeEmpty(upload));
    const source = 'sources/' + row.id;
    if (retired.discardSource) await remove(source + '/source');
    for (const file of await storage.list(source)) await clean(async () => {
      const match = /^source\.(?:(\d+)\.)?([0-9a-f-]+)$/.exec(file);
      if (!match || !idKey.test(match[2])) return;
      const key = source + '/' + file;
      const info = await storage.inspect(key);
      const expires = match[1] ? Number(match[1]) : (info?.modified ?? Date.now()) + assemblyGrace;
      if (info && info.modified < cutoff && expires < Date.now()) await storage.remove(key);
    });
    if (retired.discardSource) await clean(() => storage.removeEmpty(source));
  });

  const existing = (await storage.list('outputs')).filter(key => idKey.test(key));
  const releases = await db.mediaRelease.findMany({ where: { id: { in: existing } }, select: { playable_id: true, id: true } });
  for (const release of releases) await clean(async () => {
    await db.$transaction(async tx => {
      await lockPlayable(tx, release.playable_id, true);
      await lockQueue(tx);
      if (await tx.processingJob.count({ where: { release_id: release.id, status: 'running' } })) return;
      const pkg = await tx.hlsPackage.findUnique({ where: { release_id: release.id } });
      const qualities = await tx.qualityOutput.findMany({ where: { release_id: release.id }, include: { download: true } });
      const referenced = new Set<string>();
      for (const row of qualities) {
        for (const key of [row.hls_playlist_key, row.download?.object_key]) {
          if (key) referenced.add(posix.dirname(key));
        }
      }
      const root = 'outputs/' + release.id;
      for (const entry of await storage.list(root)) {
        const key = root + '/' + entry;
        const stat = await storage.inspect(key);
        if (!stat || stat.modified >= cutoff || key === pkg?.manifest_key) continue;
        if (!stat.directory && /^[-0-9a-f]+\.m3u8$/.test(entry)) await remove(key);
        if (stat.directory && idKey.test(entry)) {
          for (const child of await storage.list(key)) {
            const path = key + '/' + child;
            if (isVideoResolution(child) && !referenced.has(path)) await remove(path);
            if (child === 'persian.srt') await remove(path);
          }
          await clean(() => storage.removeEmpty(key));
        }
      }
    });
  });
  return failures;
}

export function notifications(db: Database, admin: string) {
  return db.adminNotification.findMany({ where: { admin_id: admin }, orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    select: { id: true, job_id: true, kind: true, created_at: true, read_at: true,
      job: { select: { release: { select: { playable_id: true } } } } } });
}

export async function readNotification(tx: Transaction, admin: string, id: string) {
  const changed = await tx.adminNotification.updateMany({ where: { id, admin_id: admin, read_at: null }, data: { read_at: new Date() } });
  if (!changed.count && !await tx.adminNotification.count({ where: { id, admin_id: admin } })) missing();
}

export async function deleteNotification(tx: Transaction, admin: string, id?: string) {
  const removed = await tx.adminNotification.deleteMany({ where: { id, admin_id: admin } });
  if (id && !removed.count) missing();
}
