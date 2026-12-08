import express, { type Request } from 'express';
import { CatalogError, fields, uuid } from '../catalog/input.js';
import { endpoint } from '../catalog/routes.js';
import { rejectBody } from '../interactions/routes.js';
import { deliveryToken, loadDelivery, mediaUnavailable } from './delivery-access.js';
import { openMedia, streamMedia } from './delivery-files.js';
import { masterPlaylist, mediaPlaylist, segmentKey, variantKey } from './delivery-hls.js';
import type { MediaStorage } from './storage.js';

const route = '/:itemId/editions/:editionId/releases/:releaseId';
const playlistType = 'application/vnd.apple.mpegurl';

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
  router.get(route + '/hls/master.m3u8', endpoint(async (db, request, response) => {
    const media = target(request);
    const delivery = await loadDelivery(db, media, 'hls', deliveryToken(request.get('authorization')));
    response.type(playlistType).send(await masterPlaylist(configured(), media, delivery));
  }));
  router.get(route + '/hls/:quality/:revision/stream.m3u8', endpoint(async (db, request, response) => {
    const media = target(request);
    const { quality, revision } = variant(request);
    const delivery = await loadDelivery(db, media, 'hls', deliveryToken(request.get('authorization')));
    const key = await variantKey(configured(), delivery, quality, revision);
    response.type(playlistType).send(await mediaPlaylist(configured(), media, key, quality, revision));
  }));
  router.get(route + '/hls/:quality/:revision/segments/:segment', endpoint(async (db, request, response) => {
    const media = target(request);
    const { quality, revision } = variant(request);
    const delivery = await loadDelivery(db, media, 'hls', deliveryToken(request.get('authorization')));
    const store = configured();
    const key = await segmentKey(store, await variantKey(store, delivery, quality, revision), request.params.segment);
    const file = await openMedia(store, key);
    try {
      if (file.size % 188n !== 0n) mediaUnavailable();
      response.type('video/mp2t').set('Content-Length', String(file.size));
      await streamMedia(response, file);
    } finally {
      await file.close();
    }
  }));
  return router;
}
