import { isVideoResolution } from './capabilities.ts';
import express, { type Request } from 'express';
import { setTimeout as delay } from 'node:timers/promises';
import { CatalogError, fields, uuid } from '../catalog/input.ts';
import { endpoint } from '../catalog/routes.ts';
import { rejectBody } from '../interactions/routes.ts';
import { deliveryToken, loadDelivery, mediaUnavailable, type DeliveryKind } from './delivery-access.ts';
import { outputVersion, sendAuthorizedPlaylist, streamMedia } from './delivery-files.ts';
import { byteRange, downloadAsset } from './delivery-download.ts';
import { currentVariantKey, masterPlaylist, mediaBase, mediaPlaylist, segmentKey, variantKey } from './delivery-hls.ts';
import { hlsFingerprint, openVerifiedMedia } from './integrity.ts';
import type { MediaStorage } from './storage.ts';

import { findCurrentUserSession } from '../user-auth/service.ts';
import { beginConsumption, finishConsumption, finishTransfer, recordWatch } from './consumption.ts';

async function optionalTracking<T>(operation: Promise<T>): Promise<T | undefined> {
  const timer = new AbortController();
  try {
    return await Promise.race([operation, delay(750, undefined, { signal: timer.signal })]);
  } catch { return undefined; }
  finally { timer.abort(); }
}

const route = '/:itemId/editions/:editionId/releases/:releaseId';

function target(request: Request, hls = false) {
  rejectBody(request);
  fields(request.query, hls ? ['watch'] : []);
  return { itemId: uuid(request.params.itemId), editionId: uuid(request.params.editionId), releaseId: uuid(request.params.releaseId) };
}

function variant(request: Request) {
  const { quality, revision } = request.params;
  if (!isVideoResolution(quality) ||
      typeof revision !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(revision)) mediaUnavailable();
  return { quality: Number(quality), revision };
}

export function createMediaDeliveryRouter(storage?: MediaStorage) {
  const router = express.Router();
  function configured() {
    if (!storage) throw new CatalogError(503, 'Media storage is unavailable.');
    return storage;
  }
  router.use((_request, response, next) => {
    response.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }).vary('Authorization');
    next();
  });
  router.post(route + '/activity/:kind', express.json({ limit: '1kb', inflate: false }), endpoint(async (db, request, response) => {
    fields(request.query, []);
    const media = { itemId: uuid(request.params.itemId), editionId: uuid(request.params.editionId),
      releaseId: uuid(request.params.releaseId) };
    const kind = request.params.kind;
    if (kind !== 'watch' && kind !== 'download') mediaUnavailable();
    const token = deliveryToken(request.get('authorization'));
    const session = token && await findCurrentUserSession(db, token);
    if (!session) throw new CatalogError(401, 'Authentication failed.');
    await loadDelivery(db, media, kind === 'watch' ? 'hls' : 'download', token);
    const body = fields(request.body, kind === 'watch' ? ['id', 'amount', 'position'] : ['id', 'amount']);
    if (kind === 'watch' && Object.keys(body).length === 0) {
      const release = await db.mediaRelease.findUnique({ where: { id: media.releaseId }, include: { source: true } });
      const duration = release?.source.duration_ms;
      if (!duration || duration <= 0n) mediaUnavailable();
      response.json({ id: await beginConsumption(db, session.user_id, media, kind, duration) });
      return;
    }
    const id = uuid(body.id);
    if (body.position !== undefined) {
      if (body.amount !== undefined || typeof body.position !== 'number' || !Number.isSafeInteger(body.position) ||
        body.position < 0 || body.position > 86400000) throw new CatalogError(400, 'Invalid playback position.');
      await recordWatch(db, session.user_id, media, id, { type: 'progress', position: body.position });
      response.status(204).end();
      return;
    }
    if (typeof body.amount !== 'string' || !/^[1-9]\\d{0,14}$/.test(body.amount)) {
      throw new CatalogError(400, 'Invalid completion amount.');
    }
    const credited = await finishConsumption(db, session.user_id, media, kind, id, BigInt(body.amount));
    response.status(credited ? 204 : 202).end();
  }));
  async function observe(db: Parameters<typeof recordWatch>[0], request: Request,
    media: ReturnType<typeof target>, token: string | undefined, event: Parameters<typeof recordWatch>[4]) {
    const id = request.query.watch;
    if (request.method !== 'GET' || !token || typeof id !== 'string') return;
    try {
      const session = await findCurrentUserSession(db, token);
      if (session) await recordWatch(db, session.user_id, media, uuid(id), event);
    } catch { /* Telemetry must not block media delivery. */ }
  }

  router.get('/:itemId', endpoint(async (db, request, response) => {
    rejectBody(request);
    fields(request.query, []);
    const itemId = uuid(request.params.itemId);
    const token = deliveryToken(request.get('authorization'));
    const store = configured();
    const editions = await db.videoEdition.findMany({ where: { playable_id: itemId, active_release_id: { not: null } } });
    const available = [];
    for (const edition of editions) {
      const media = { itemId, editionId: edition.id, releaseId: edition.active_release_id! };
      const base = mediaBase(media);
      async function optional(kind: DeliveryKind) {
        try { return await loadDelivery(db, media, kind, token); }
        catch (error) {
          if (error instanceof CatalogError && error.status === 404) return undefined;
          throw error;
        }
      }
      const hls = await optional('hls');
      const download = await optional('download');
      let masterUrl = null;
      if (hls) {
        try {
          await masterPlaylist(store, media, hls);
          masterUrl = base + '/hls/master.m3u8';
        } catch (error) {
          if (!(error instanceof CatalogError && error.status === 404)) throw error;
        }
      }
      const downloads = [];
      for (const row of download?.qualities ?? []) {
        const asset = row.download!;
        let file;
        try { file = await openVerifiedMedia(store, asset.object_key); }
        catch (error) {
          if (error instanceof CatalogError && error.status === 404) continue;
          throw error;
        }
        try {
          if (file.size === asset.size_bytes) downloads.push({
            quality: row.resolution, sizeBytes: file.size.toString(), durationMs: asset.duration_ms.toString(),
            url: `${base}/downloads/${row.resolution}/${outputVersion(asset.object_key)}/video.mp4`,
          });
        } finally { await file.close(); }
      }
      if (masterUrl || downloads.length) available.push({ edition: edition.edition_kind, masterUrl, downloads });
    }
    if (!available.length) mediaUnavailable();
    response.json({ editions: available });
  }));
  router.get(route + '/hls/master.m3u8', endpoint(async (db, request, response) => {
    const media = target(request, true);
    const token = deliveryToken(request.get('authorization'));
    const delivery = await loadDelivery(db, media, 'hls', token);
    const body = await masterPlaylist(configured(), media, delivery);
    await sendAuthorizedPlaylist(response, body, async () => {
      const current = await loadDelivery(db, media, 'hls', token);
      if (current.masterKey !== delivery.masterKey || current.qualities.length !== delivery.qualities.length ||
          current.qualities.some((row, index) => row.resolution !== delivery.qualities[index].resolution ||
            row.hls_playlist_key !== delivery.qualities[index].hls_playlist_key)) mediaUnavailable();
      await optionalTracking(observe(db, request, media, token, { type: 'master' }));
      return current;
    });
  }));
  router.get(route + '/hls/:quality/:revision/stream.m3u8', endpoint(async (db, request, response) => {
    const media = target(request, true);
    const { quality, revision } = variant(request);
    const token = deliveryToken(request.get('authorization'));
    const delivery = await loadDelivery(db, media, 'hls', token);
    const store = configured();
    const key = await variantKey(store, delivery, quality, revision);
    const body = await mediaPlaylist(store, media, key, quality, revision);
    await sendAuthorizedPlaylist(response, body, async () => {
      const current = await loadDelivery(db, media, 'hls', token);
      if (current.masterKey !== delivery.masterKey || currentVariantKey(current, quality, revision) !== key) mediaUnavailable();
      const duration = Math.round(body.split('\n').reduce((sum, line) => line.startsWith('#EXTINF:')
        ? sum + Number(line.slice(8, -1)) * 1000 : sum, 0));
      await optionalTracking(observe(db, request, media, token, { type: 'variant', key: revision, duration }));
      return current;
    });
  }));
  router.get(route + '/hls/:quality/:revision/segments/:segment', endpoint(async (db, request, response) => {
    const media = target(request, true);
    const { quality, revision } = variant(request);
    const token = deliveryToken(request.get('authorization'));
    const delivery = await loadDelivery(db, media, 'hls', token);
    const store = configured();
    const { key, playlistDigest, range } = await segmentKey(store, await variantKey(store, delivery, quality, revision), request.params.segment);
    const file = await openVerifiedMedia(store, key, hlsFingerprint(key, playlistDigest));
    try {
      if (file.size % 188n !== 0n) mediaUnavailable();
      const completed = await streamMedia(response, file, async () => {
        const window = await loadDelivery(db, media, 'hls', token);
        currentVariantKey(window, quality, revision);
        return window;
      }, () => { response.type('video/mp2t').set('Content-Length', String(file.size)); });
      if (completed) await observe(db, request, media, token, { type: 'segment', key: revision, range });
    } finally {
      await file.close();
    }
  }));
  router.get(route + '/downloads/:quality/:revision/video.mp4', endpoint(async (db, request, response) => {
    const media = target(request);
    const { quality, revision } = variant(request);
    const token = deliveryToken(request.get('authorization'));
    const delivery = await loadDelivery(db, media, 'download', token);
    const asset = downloadAsset(delivery, quality, revision);
    const file = await openVerifiedMedia(configured(), asset.object_key);
    try {
      if (file.size !== asset.size_bytes) mediaUnavailable();
      const etag = '"' + revision + '"';
      const ifRange = request.get('if-range');
      const range = byteRange(request.method === 'GET' && (ifRange === undefined || ifRange === etag)
        ? request.get('range') : undefined, file.size);
      if (range === null) {
        response.set({ ETag: etag, 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes */' + file.size }).status(416).end();
        return;
      }
      const tracked = request.method === 'GET' && request.get('range') === undefined
        && request.get('x-cin-verified-download') === '1' && token;
      const session = tracked ? await optionalTracking(findCurrentUserSession(db, token)) : undefined;
      const activity = session ? await optionalTracking(beginConsumption(db, session.user_id, media, 'download', file.size)) : undefined;
      const completed = await streamMedia(response, file, async () => {
        const window = await loadDelivery(db, media, 'download', token);
        if (downloadAsset(window, quality, revision).size_bytes !== file.size) mediaUnavailable();
        return window;
      }, () => {
        if (activity) response.set('X-CIN-Download-Activity', activity);
        response.set({ ETag: etag, 'Accept-Ranges': 'bytes' });
        response.type('video/mp4').set('Content-Disposition', 'attachment; filename="video.mp4"');
        if (range) {
          response.status(206).set({ 'Content-Range': `bytes ${range.start}-${range.end}/${file.size}`,
            'Content-Length': String(range.end - range.start + 1) });
        } else response.set('Content-Length', String(file.size));
      }, range);
      if (completed && activity && session) {
        for (const wait of [0, 250, 1000]) {
          if (wait) await delay(wait);
          try {
            await finishTransfer(db, session.user_id, media, activity);
            break;
          } catch { /* Retry telemetry after the response has finished. */ }
        }
      }
    } finally {
      await file.close();
    }
  }));
  return router;
}
