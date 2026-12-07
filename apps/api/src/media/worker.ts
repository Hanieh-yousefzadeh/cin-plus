import { setTimeout as pause } from 'node:timers/promises';
import type { Database } from '../user-auth/service.js';
import { randomUUID } from 'node:crypto';
import { probe, render } from './ffmpeg.js';
import { claimJob, extendLease, finishJob } from './jobs.js';
import { cleanupTemporary } from './operations.js';
import { commitOutputs, refreshMedia } from './outputs.js';
import type { MediaStorage } from './storage.js';
import { enqueue, positiveEnv } from './uploads.js';

export async function processNext(db: Database, storage: MediaStorage, capacity: number, leaseMs: number, stopping?: AbortSignal) {
  if (stopping?.aborted) return false;
  const lease = await claimJob(db, capacity, leaseMs);
  if (!lease) return false;
  const job = await db.processingJob.findUniqueOrThrow({ where: { id: lease.id },
    include: { release: { include: { source: true, subtitle: true } } } });
  const abort = new AbortController();
  const signal = stopping ? AbortSignal.any([abort.signal, stopping]) : abort.signal;
  let pulse: Promise<void> | undefined;
  const heartbeat = setInterval(() => {
    if (pulse) return;
    pulse = extendLease(db, lease, leaseMs).then(ok => { if (!ok) abort.abort(); }, () => abort.abort())
      .finally(() => { pulse = undefined; });
  }, Math.floor(leaseMs / 3));
  try {
    if (job.release.status === 'superseded') throw new Error('Media release is no longer active.');
    if (job.resolution === null) {
      const { height, duration } = await probe(storage, job.release.source.object_key, signal);
      if (!signal.aborted) await finishJob(db, lease, async tx => {
        const release = await tx.mediaRelease.findUniqueOrThrow({ where: { id: job.release_id } });
        if (release.status === 'superseded') throw new Error('Media release is no longer active.');
        const resolutions = [480, 720, 1080].filter(resolution => resolution <= height);
        for (const resolution of resolutions) {
          await tx.qualityOutput.upsert({
            where: { release_id_resolution: { release_id: job.release_id, resolution } },
            create: { id: randomUUID(), release_id: job.release_id, resolution, hls_status: 'pending', download_status: 'pending' },
            update: {},
          });
          await enqueue(tx, job.release_id, job.source_id, job.scope, resolution);
        }
        await tx.sourceFile.update({ where: { id: job.source_id }, data: { duration_ms: duration } });
      }, job.release.playable_id, true);
    } else {
      const directory = `outputs/${job.release_id}/${lease.lease_token}`;
      const result = await render(storage, job.release.source.object_key, job.release.subtitle?.object_key,
        directory, job.scope, job.resolution, signal);
      if (!signal.aborted) await commitOutputs(db, storage, lease, job, result);
    }
  } catch {
    if (!stopping?.aborted) await finishJob(db, lease);
  } finally {
    clearInterval(heartbeat);
    await pulse;
  }
  return true;
}

export async function runWorker(db: Database, storage: MediaStorage, signal: AbortSignal) {
  const capacity = positiveEnv('MEDIA_WORKERS', 2, 64);
  const leaseMs = positiveEnv('MEDIA_LEASE_MS', 15000, 2_147_483_647);
  if (leaseMs < 300) throw new Error('MEDIA_LEASE_MS is too short.');
  const checkInterval = positiveEnv('MEDIA_CHECK_INTERVAL_MS', 30000, 2_147_483_647);
  const retention = positiveEnv('MEDIA_TEMP_TTL_MS', 86_400_000, 2_147_483_647);
  let nextCleanup = 0;
  const slots = Array.from({ length: capacity }, async () => {
    while (!signal.aborted) {
      try {
        if (await processNext(db, storage, capacity, leaseMs, signal)) continue;
      } catch { console.error('Media worker iteration failed.'); }
      await pause(500, undefined, { signal }).catch(() => {});
    }
  });

  const maintenance = async () => {
    while (!signal.aborted) {
      try {
        if (Date.now() >= nextCleanup) {
          await cleanupTemporary(db, storage, retention);
          nextCleanup = Date.now() + Math.min(retention, 3_600_000);
        }
        const active = await db.videoEdition.findMany({ where: { active_release_id: { not: null } },
          distinct: ['playable_id'], select: { playable_id: true } });
        for (const row of active) {
          if (signal.aborted) break;
          await refreshMedia(db, storage, row.playable_id);
        }
      } catch { console.error('Media health check failed.'); }
      await pause(checkInterval, undefined, { signal }).catch(() => {});
    }
  };
  await Promise.all([...slots, maintenance()]);
}
