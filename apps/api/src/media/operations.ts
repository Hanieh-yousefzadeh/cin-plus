import { posix } from 'node:path';
import { missing } from '../catalog/service.js';
import type { Database, Transaction } from '../user-auth/service.js';
import { lockPlayable, lockQueue } from './locking.js';
import type { MediaStorage } from './storage.js';
import { lockUpload } from './uploads.js';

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
      + await bytesOnDisk(storage, 'outputs')).toString();
  }
  if (!await db.playableItem.findUnique({ where: { catalog_item_id: playable }, select: { kind: true } })) missing();
  const uploads = await db.uploadSession.findMany({ where: { playable_id: playable }, select: { id: true } });
  const releases = await db.mediaRelease.findMany({ where: { playable_id: playable }, select: { id: true } });
  let total = 0n;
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
  const cutoff = new Date(Date.now() - retentionMs);
  const sessions = await db.uploadSession.findMany({ where: {
    OR: [{ status: 'open', expires_at: { lte: new Date() } }, { status: { in: ['expired', 'completed'] } }],
  }, select: { id: true, playable_id: true } });
  for (const row of sessions) {
    const discardSource = await db.$transaction(async tx => {
      const upload = await lockUpload(tx, row.playable_id, row.id);
      if (upload.status === 'open') {
        if (upload.expires_at > new Date()) return null;
        await tx.uploadSession.update({ where: { id: upload.id }, data: { status: 'expired' } });
      }
      await tx.uploadPart.deleteMany({ where: { upload_id: upload.id } });
      return upload.status !== 'completed' && !upload.source;
    });
    if (discardSource === null) continue;
    await storage.remove('uploads/' + row.id);
    if (discardSource) await storage.remove('sources/' + row.id);
  }

  const existing = (await storage.list('outputs')).filter(key => idKey.test(key));
  const releases = await db.mediaRelease.findMany({ where: { id: { in: existing } }, select: { playable_id: true, id: true } });
  for (const release of releases) {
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
        if (!stat || stat.modified >= cutoff.valueOf() || key === pkg?.manifest_key) continue;
        if (!stat.directory && /^[-0-9a-f]+\.m3u8$/.test(entry)) await storage.remove(key);
        if (stat.directory && idKey.test(entry)) {
          for (const child of await storage.list(key)) {
            const path = key + '/' + child;
            if (/^(480|720|1080)$/.test(child) && !referenced.has(path)) await storage.remove(path);
            if (child === 'persian.srt') await storage.remove(path);
          }
          if (!(await storage.list(key)).length) await storage.remove(key);
        }
      }
    });
  }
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
