import express, { type Request } from 'express';
import { CatalogError, fields, uuid } from '../catalog/input.ts';
import { endpoint } from '../catalog/routes.ts';
import { rejectBody } from '../interactions/routes.ts';
import { deliveryToken, loadDelivery, mediaUnavailable, type DeliveryKind } from './delivery-access.ts';
import { outputVersion, sendAuthorizedPlaylist, streamMedia } from './delivery-files.ts';
import { byteRange, downloadAsset } from './delivery-download.ts';
import { currentVariantKey, masterPlaylist, mediaBase, mediaPlaylist, segmentKey, variantKey } from './delivery-hls.ts';
import { hlsFingerprint, openVerifiedMedia } from './integrity.ts';
import type { MediaStorage } from './storage.ts';

const route = '/:itemId/editions/:editionId/releases/:releaseId';

function target(request: Request) {
  rejectBody(request);
  fields(request.query, []);
  return { itemId: uuid(request.params.itemId), editionId: uuid(request.params.editionId), releaseId: uuid(request.params.releaseId) };
}

function variant(request: Request) {
  const { quality, revision } = request.params;
  if (typeof quality !== 'string' || !['480', '720', '1080'].includes(quality) ||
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
    const media = target(request);
    const token = deliveryToken(request.get('authorization'));
    const delivery = await loadDelivery(db, media, 'hls', token);
    const body = await masterPlaylist(configured(), media, delivery);
    await sendAuthorizedPlaylist(response, body, async () => {
      const current = await loadDelivery(db, media, 'hls', token);
      if (current.masterKey !== delivery.masterKey || current.qualities.length !== delivery.qualities.length ||
          current.qualities.some((row, index) => row.resolution !== delivery.qualities[index].resolution ||
            row.hls_playlist_key !== delivery.qualities[index].hls_playlist_key)) mediaUnavailable();
      return current;
    });
  }));
  router.get(route + '/hls/:quality/:revision/stream.m3u8', endpoint(async (db, request, response) => {
    const media = target(request);
    const { quality, revision } = variant(request);
    const token = deliveryToken(request.get('authorization'));
    const delivery = await loadDelivery(db, media, 'hls', token);
    const store = configured();
    const key = await variantKey(store, delivery, quality, revision);
    const body = await mediaPlaylist(store, media, key, quality, revision);
    await sendAuthorizedPlaylist(response, body, async () => {
      const current = await loadDelivery(db, media, 'hls', token);
      if (current.masterKey !== delivery.masterKey || currentVariantKey(current, quality, revision) !== key) mediaUnavailable();
      return current;
    });
  }));
  router.get(route + '/hls/:quality/:revision/segments/:segment', endpoint(async (db, request, response) => {
    const media = target(request);
    const { quality, revision } = variant(request);
    const token = deliveryToken(request.get('authorization'));
    const delivery = await loadDelivery(db, media, 'hls', token);
    const store = configured();
    const { key, playlistDigest } = await segmentKey(store, await variantKey(store, delivery, quality, revision), request.params.segment);
    const file = await openVerifiedMedia(store, key, hlsFingerprint(key, playlistDigest));
    try {
      if (file.size % 188n !== 0n) mediaUnavailable();
      await streamMedia(response, file, async () => {
        const window = await loadDelivery(db, media, 'hls', token);
        currentVariantKey(window, quality, revision);
        return window;
      }, () => { response.type('video/mp2t').set('Content-Length', String(file.size)); });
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
      await streamMedia(response, file, async () => {
        const window = await loadDelivery(db, media, 'download', token);
        if (downloadAsset(window, quality, revision).size_bytes !== file.size) mediaUnavailable();
        return window;
      }, () => {
        response.set({ ETag: etag, 'Accept-Ranges': 'bytes' });
        response.type('video/mp4').set('Content-Disposition', 'attachment; filename="video.mp4"');
        if (range) {
          response.status(206).set({ 'Content-Range': `bytes ${range.start}-${range.end}/${file.size}`,
            'Content-Length': String(range.end - range.start + 1) });
        } else response.set('Content-Length', String(file.size));
      }, range);
    } finally {
      await file.close();
    }
  }));
  return router;
}
