import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.ts';
import { fields, invalid } from '../catalog/input.ts';
import { endpoint } from '../catalog/routes.ts';
import { requireActiveAdminSession } from '../catalog/service.ts';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.ts';
import { videoResolutions } from '../media/capabilities.ts';

export const playbackSettingsRouter = express.Router();
export const adminPlaybackSettingsRouter = express.Router();

playbackSettingsRouter.get('/', noStore, endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  const settings: Record<'movies' | 'series', number | null> = { movies: null, series: null };
  for (const { kind, quality } of await db.playbackQualitySetting.findMany()) {
    if (kind === 'movies' || kind === 'series') settings[kind] = quality;
  }
  response.json(settings);
}));

adminPlaybackSettingsRouter.use(noStore, requireAdminSession);
adminPlaybackSettingsRouter.put('/', express.json({ limit: '1kb', inflate: false }), endpoint(async (db, request, response) => {
  fields(request.query, []);
  const { kind, quality } = fields(request.body, ['kind', 'quality']);
  if ((kind !== 'movies' && kind !== 'series') || typeof quality !== 'number' || !videoResolutions.includes(quality)) invalid();
  await db.$transaction(async tx => {
    await requireActiveAdminSession(tx, response.locals.adminSession);
    await tx.playbackQualitySetting.upsert({
      where: { kind },
      create: { kind, quality },
      update: { quality },
    });
  });
  response.status(204).end();
}));
adminPlaybackSettingsRouter.use(handleBodyError);
