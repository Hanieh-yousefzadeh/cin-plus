import { isVideoResolution } from './capabilities.ts';
import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.ts';
import { CatalogError, fields, invalid, uuid } from '../catalog/input.ts';
import { endpoint } from '../catalog/routes.ts';
import { catalogWrite } from '../catalog/service.ts';
import { acceptPart, beginUpload, completeUpload, positiveEnv, readUpload, stagePart, uploadInput } from './uploads.ts';
import { cancelJob, retryJob } from './jobs.ts';
import { confirmMediaRecovery, manageQuality } from './outputs.ts';
import { rejectBody } from '../interactions/routes.ts';
import { deleteNotification, listEditions, notifications, readNotification, storageUsage } from './operations.ts';
import type { MediaStorage } from './storage.ts';

export function createMediaRouter(storage?: MediaStorage) {
  const router = express.Router();
  router.use((_request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });
  router.use(requireAdminSession);
  const json = express.json({ limit: '8kb', inflate: false });
  const uploads = '/items/:item/uploads';

  function configured() {
    if (!storage) throw new CatalogError(503, 'Media storage is unavailable.');
    return storage;
  }

  router.post(uploads, json, endpoint(async (db, request, response) => {
    configured();
    const id = uuid(request.params.item);
    const input = uploadInput(request.body);
    const upload = await catalogWrite(db, response.locals.adminSession, tx => beginUpload(tx, id, input));
    response.status(201).json({ id: upload.id, partBytes: upload.part_bytes, expiresAt: upload.expires_at });
  }));

  router.get(uploads + '/:upload', endpoint(async (db, request, response) => {
    const upload = await readUpload(db, uuid(request.params.item), uuid(request.params.upload));
    const received = upload.status === 'completed' ? upload.size_expected : upload.parts.reduce((sum, part) => sum + BigInt(part.size_bytes), 0n);
    response.json({ id: upload.id, status: upload.status, partBytes: upload.part_bytes,
      sizeBytes: upload.size_expected.toString(), receivedBytes: received.toString(), expiresAt: upload.expires_at,
      acceptedParts: upload.parts.map(part => part.part_number), sourceId: upload.source?.id ?? null });
  }));

  router.put(uploads + '/:upload/parts/:part', endpoint(async (db, request, response) => {
    const files = configured();
    const playable = uuid(request.params.item);
    const upload = uuid(request.params.upload);
    const value = request.params.part;
    if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}$/.test(value) || Number(value) > 2147483647
        || !request.is('application/octet-stream') || (request.get('content-encoding') ?? 'identity') !== 'identity') invalid();
    const part = Number(value);
    const staged = await stagePart(db, files, playable, upload, part, request.get('content-length'), request);
    let accepted: boolean;
    try {
      accepted = await catalogWrite(db, response.locals.adminSession, tx => acceptPart(tx, playable, upload, part, staged));
    } catch (error) {
      // CatalogError means the transaction rejected this part. With an unknown commit outcome,
      // keep the file for reference-aware cleanup instead of risking deletion of a registered chunk.
      if (error instanceof CatalogError) await files.remove(staged.key).catch(() => console.error('Media staging cleanup failed.'));
      throw error;
    }
    if (!accepted) await files.remove(staged.key).catch(() => console.error('Media staging cleanup failed.'));
    response.status(204).end();
  }));

  router.post(uploads + '/:upload/complete', endpoint(async (db, request, response) => {
    const files = configured();
    const item = uuid(request.params.item);
    const upload = uuid(request.params.upload);
    const timeout = positiveEnv('MEDIA_ASSEMBLY_TIMEOUT_MS', 300_000, 2_147_483_647);
    response.json(await catalogWrite(db, response.locals.adminSession, tx => completeUpload(tx, files, item, upload, timeout), timeout));
  }));

  router.post('/items/:item/jobs/:job/cancel', endpoint(async (db, request, response) => {
    await catalogWrite(db, response.locals.adminSession,
      tx => cancelJob(tx, uuid(request.params.item), uuid(request.params.job)));
    response.status(204).end();
  }));

  router.post('/items/:item/jobs/:job/retry', endpoint(async (db, request, response) => {
    response.status(202).json(await catalogWrite(db, response.locals.adminSession,
      tx => retryJob(tx, uuid(request.params.item), uuid(request.params.job))));
  }));

  router.get('/items/:item/editions', endpoint(async (db, request, response) => {
    response.json(await listEditions(db, uuid(request.params.item)));
  }));

  router.post('/items/:item/confirm-recovery', endpoint(async (db, request, response) => {
    rejectBody(request);
    if (fields(request.query, ['confirm']).confirm !== 'true') invalid();
    const item = uuid(request.params.item);
    await catalogWrite(db, response.locals.adminSession, tx => confirmMediaRecovery(tx, configured(), item));
    response.status(204).end();
  }));

  for (const action of ['enable', 'disable', 'delete', 'regenerate'] as const) {
    router.post(`/items/:item/editions/:edition/qualities/:resolution/${action}`, endpoint(async (db, request, response) => {
      const playable = uuid(request.params.item);
      const edition = uuid(request.params.edition);
      const resolution = Number(request.params.resolution);
      if (!isVideoResolution(request.params.resolution)) invalid();
      if (action === 'delete' && request.query.confirm !== 'true') invalid();
      const result = await catalogWrite(db, response.locals.adminSession,
        tx => manageQuality(tx, configured(), playable, edition, resolution, action));
      if (action === 'regenerate') response.status(202).json(result);
      else response.status(204).end();
    }));
  }

  router.get(['/storage', '/items/:item/storage'], endpoint(async (db, request, response) => {
    response.json({ bytes: await storageUsage(db, configured(), request.params.item ? uuid(request.params.item) : undefined) });
  }));

  router.use((error: unknown, _request: express.Request, response: express.Response, next: express.NextFunction) => {
    if (typeof error === 'object' && error && 'type' in error) {
      if (error.type === 'entity.parse.failed') { response.status(400).json({ error: 'Invalid media request.' }); return; }
      if (error.type === 'entity.too.large') { response.status(413).json({ error: 'Media request is too large.' }); return; }
      if (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') {
        response.status(415).json({ error: 'Unsupported media request encoding.' }); return;
      }
    }
    next(error);
  });
  return router;
}

export function createNotificationsRouter() {
  const router = express.Router();
  router.use((_request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });
  router.use(requireAdminSession);
  router.get('/', endpoint(async (db, _request, response) => {
    response.json(await notifications(db, response.locals.adminSession.admin_id));
  }));
  router.post('/:id/read', endpoint(async (db, request, response) => {
    const session = response.locals.adminSession;
    await catalogWrite(db, session, tx => readNotification(tx, session.admin_id, uuid(request.params.id)));
    response.status(204).end();
  }));
  router.delete(['/', '/:id'], endpoint(async (db, request, response) => {
    const session = response.locals.adminSession;
    const id = request.params.id ? uuid(request.params.id) : undefined;
    if (!id && request.query.confirm !== 'true') invalid();
    await catalogWrite(db, session, tx => deleteNotification(tx, session.admin_id, id));
    response.status(204).end();
  }));
  return router;
}
