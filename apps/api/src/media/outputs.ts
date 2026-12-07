import { randomUUID } from 'node:crypto';
import type { CatalogMediaReadiness } from '../catalog/lifecycle.js';
import { missing } from '../catalog/service.js';
import type { Database, Transaction } from '../user-auth/service.js';
import { inspectMaster, inspectVariant, writeMaster, type Rendition } from './ffmpeg.js';
import { finishJob, type Lease } from './jobs.js';
import { lockPlayable } from './locking.js';
import type { MediaStorage } from './storage.js';
import { enqueue, mediaConflict } from './uploads.js';

const healthyOutput = { enabled: true, deleted_at: null, hls_status: 'ready', hls_playlist_key: { not: null } } as const;

async function viable(storage: MediaStorage, key: string) {
  try { await inspectVariant(storage, key); return true; }
  catch { return false; }
}

async function rewriteMaster(tx: Transaction, storage: MediaStorage, release: string) {
  const variants = await tx.qualityOutput.findMany({ where: { release_id: release, ...healthyOutput } });
  if (!variants.length) {
    await tx.hlsPackage.updateMany({ where: { release_id: release }, data: { health: 'unhealthy' } });
    return false;
  }
  const keys = variants.map(quality => ({ resolution: quality.resolution, key: quality.hls_playlist_key! }));
  const previous = await tx.hlsPackage.findUnique({ where: { release_id: release } });
  if (previous?.health === 'healthy') {
    try { await inspectMaster(storage, previous.manifest_key, keys.map(quality => quality.key)); return true; }
    catch { /* Replace a stale or damaged manifest with a new immutable version. */ }
  }
  const manifest = `outputs/${release}/${randomUUID()}.m3u8`;
  await writeMaster(storage, manifest, keys);
  await inspectMaster(storage, manifest, keys.map(quality => quality.key));
  const pkg = await tx.hlsPackage.upsert({ where: { release_id: release },
    create: { id: randomUUID(), release_id: release, manifest_key: manifest, health: 'healthy' },
    update: { manifest_key: manifest, health: 'healthy' } });
  await tx.qualityOutput.updateMany({ where: { id: { in: variants.map(quality => quality.id) } }, data: { hls_package_id: pkg.id } });
  return true;
}

async function refreshLocked(tx: Transaction, storage: MediaStorage, playable: string, wasPublished: boolean) {
  const active = await tx.mediaRelease.findMany({ where: { playable_id: playable, active_for: { isNot: null } },
    include: { qualities: true } });
  let anyHealthy = false;
  for (const release of active) {
    for (const quality of release.qualities) {
      if (!quality.enabled || quality.deleted_at || !quality.hls_playlist_key) continue;
      const state = await viable(storage, quality.hls_playlist_key) ? 'ready' : 'unhealthy';
      if (state !== quality.hls_status) await tx.qualityOutput.update({ where: { id: quality.id }, data: { hls_status: state } });
    }
    if (await rewriteMaster(tx, storage, release.id)) anyHealthy = true;
  }
  if (!anyHealthy && wasPublished) {
    await tx.playableItem.update({ where: { catalog_item_id: playable }, data: { republish_required: true } });
  }
  return anyHealthy;
}

export function mediaReadiness(storage: MediaStorage): CatalogMediaReadiness {
  return {
    async hasHealthyHls(tx, playable) {
      const active = await tx.mediaRelease.findMany({ where: { playable_id: playable, active_for: { isNot: null } },
        include: { hls: true, qualities: { where: healthyOutput } } });
      for (const release of active) {
        if (release.hls?.health !== 'healthy' || !release.qualities.length) continue;
        try {
          const playlists = release.qualities.map(quality => quality.hls_playlist_key!);
          await inspectMaster(storage, release.hls.manifest_key, playlists);
          for (const key of playlists) await inspectVariant(storage, key);
          return true;
        } catch { /* An unreadable output cannot authorize publication. */ }
      }
      return false;
    },
  };
}

export async function refreshMedia(db: Database, storage: MediaStorage, playable: string) {
  return db.$transaction(async tx => {
    const item = await lockPlayable(tx, playable, true);
    return refreshLocked(tx, storage, playable, item.published_at !== null);
  });
}

export async function playbackReady(db: Database, storage: MediaStorage, playable: string) {
  return db.$transaction(async tx => {
    const item = await lockPlayable(tx, playable, true);
    if (!item.published_at || item.deleted_at || item.playable?.republish_required) return false;
    if (item.playable?.season_id) {
      const season = await tx.season.findUniqueOrThrow({ where: { id: item.playable.season_id },
        include: { series: { include: { item: true } } } });
      if (!season.published_at || season.deleted_at || !season.series.item.published_at || season.series.item.deleted_at) return false;
    }
    const healthy = await refreshLocked(tx, storage, playable, true);
    if (!healthy) return false;
    if (await mediaReadiness(storage).hasHealthyHls(tx, playable)) return true;
    await tx.playableItem.update({ where: { catalog_item_id: playable }, data: { republish_required: true } });
    return false;
  });
}

async function activate(tx: Transaction, storage: MediaStorage, releaseId: string) {
  const release = await tx.mediaRelease.findUniqueOrThrow({ where: { id: releaseId },
    include: { edition: true, qualities: { include: { download: true } } } });
  if (release.edition.active_release_id === release.id) return;
  const [latest] = await tx.$queryRaw<{ id: string }[]>`
    SELECT r.id FROM "MediaRelease" r JOIN "ProcessingJob" j ON j.release_id = r.id
      WHERE r.edition_id = ${release.edition_id}::uuid AND j.predecessor_id IS NULL AND j.resolution IS NULL
      GROUP BY r.id ORDER BY MIN(j.queue_number) DESC LIMIT 1`;
  if (latest?.id !== release.id || !release.qualities.length) return;
  const active = release.edition.active_release_id;
  if (active && !release.qualities.every(row => row.hls_status === 'ready' && row.download_status === 'ready')) return;
  for (const row of release.qualities) {
    if (active) {
      const download = row.download && await storage.inspect(row.download.object_key);
      if (!download || download.directory || download.bytes !== row.download?.size_bytes) {
        throw new Error('Invalid download output at activation.');
      }
    }
    if (row.hls_status === 'ready' && row.hls_playlist_key && !await viable(storage, row.hls_playlist_key)) {
      throw new Error('Invalid HLS output at activation.');
    }
  }
  if (!await rewriteMaster(tx, storage, release.id)) return;
  if (active) await tx.mediaRelease.update({ where: { id: active }, data: { status: 'superseded' } });
  await tx.mediaRelease.update({ where: { id: release.id }, data: { status: 'active', validated_at: new Date() } });
  await tx.videoEdition.update({ where: { id: release.edition_id }, data: { active_release_id: release.id } });
}

export function commitOutputs(db: Database, storage: MediaStorage, lease: Lease,
  job: { release_id: string; scope: string; source_id: string; release: { playable_id: string } }, results: Rendition[]) {
  return finishJob(db, lease, async tx => {
    const release = await tx.mediaRelease.findUniqueOrThrow({ where: { id: job.release_id } });
    if (release.status === 'superseded' || !results.length) throw mediaConflict();
    for (const output of results) {
      const data = job.scope === 'hls'
        ? { hls_status: 'ready', hls_playlist_key: output.key, hls_bytes: output.size }
        : { download_status: 'ready' };
      const quality = await tx.qualityOutput.upsert({
        where: { release_id_resolution: { release_id: release.id, resolution: output.resolution } },
        create: { id: randomUUID(), release_id: release.id, resolution: output.resolution,
          hls_status: 'pending', download_status: 'pending', ...data },
        update: data,
      });
      if (job.scope === 'download') {
        const asset = { object_key: output.key, size_bytes: output.size, duration_ms: output.duration };
        await tx.downloadAsset.upsert({ where: { quality_id: quality.id }, create: { quality_id: quality.id, ...asset }, update: asset });
      }
    }
    await tx.sourceFile.update({ where: { id: job.source_id }, data: { duration_ms: results[0].duration } });
    if (release.status === 'active' && job.scope === 'hls') await rewriteMaster(tx, storage, release.id);
    await activate(tx, storage, release.id);
  }, job.release.playable_id);
}

export async function manageQuality(tx: Transaction, storage: MediaStorage, playable: string, editionId: string,
  resolution: number, action: 'enable' | 'disable' | 'delete' | 'regenerate') {
  const item = await lockPlayable(tx, playable);
  const edition = await tx.videoEdition.findFirst({ where: { id: editionId, playable_id: playable, active_release_id: { not: null } },
    include: { active: true } });
  if (!edition?.active) missing();
  const release = edition.active;
  const quality = await tx.qualityOutput.findUnique({ where: { release_id_resolution: { release_id: release.id, resolution } },
    include: { download: true } });
  const pending = await tx.processingJob.count({ where: { release_id: release.id, status: { in: ['queued', 'running'] },
    OR: [{ resolution: null }, { resolution }] } });
  if (pending) throw mediaConflict();
  if (action === 'regenerate') {
    if (quality?.deleted_at) await tx.qualityOutput.update({ where: { id: quality.id }, data: { deleted_at: null } });
    return { jobIds: [(await enqueue(tx, release.id, release.source_id, 'hls', resolution)).id,
      (await enqueue(tx, release.id, release.source_id, 'download', resolution)).id] };
  }
  if (!quality || quality.deleted_at) missing();
  if (action === 'enable') {
    const hls = quality.hls_playlist_key && await viable(storage, quality.hls_playlist_key);
    const download = quality.download && await storage.inspect(quality.download.object_key);
    if (!hls && (!download || download.directory || download.bytes <= 0n)) throw mediaConflict();
  }
  if (action === 'delete' && quality.enabled) throw mediaConflict();
  const data = action === 'delete' ? { deleted_at: new Date(), hls_playlist_key: null, hls_package_id: null,
    hls_bytes: null, hls_status: 'deleted', download_status: 'deleted' } : { enabled: action === 'enable' };
  await tx.qualityOutput.update({ where: { id: quality.id }, data });
  if (action === 'delete' && quality.download) await tx.downloadAsset.delete({ where: { quality_id: quality.id } });
  await refreshLocked(tx, storage, playable, item.published_at !== null);
  return {};
}
