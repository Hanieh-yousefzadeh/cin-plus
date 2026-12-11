import express from 'express';
import { CatalogError, fields } from '../catalog/input.ts';
import { endpoint } from '../catalog/routes.ts';
import { noStore, rejectBody } from '../interactions/routes.ts';
import { assetMediaType, configuredAssetStorage, removeAssetQuietly, sendAsset, storeAsset } from '../media/assets.ts';
import { mediaUnavailable } from '../media/delivery-access.ts';
import type { MediaStorage } from '../media/storage.ts';
import { withSubscriptionUser } from '../subscription-orders/session.ts';
import { requireUserSession } from '../user-auth/routes.ts';
import type { Database, UserSession } from '../user-auth/service.ts';

function setImage(db: Database, session: UserSession, key: string | null, markWritten?: () => void) {
  return withSubscriptionUser(db, session, async (tx, id) => {
    const previous = await tx.userProfile.findUnique({ where: { account_id: id }, select: { image_key: true } });
    if (key !== null) {
      await tx.userProfile.upsert({ where: { account_id: id },
        create: { account_id: id, image_key: key }, update: { image_key: key } });
    } else if (previous?.image_key) {
      await tx.userProfile.update({ where: { account_id: id }, data: { image_key: null } });
    }
    markWritten?.();
    return previous?.image_key;
  });
}

function currentImage(db: Database, session: UserSession) {
  return withSubscriptionUser(db, session, async (tx, id) => {
    const [image] = await tx.$queryRaw<{ image_key: string | null; now_us: bigint; expires_us: bigint }[]>`
      SELECT profile.image_key, (extract(epoch FROM clock_timestamp()) * 1000000)::bigint AS now_us,
        (extract(epoch FROM session.expires_at) * 1000000)::bigint AS expires_us
      FROM "AuthSession" AS session LEFT JOIN "UserProfile" AS profile ON profile.account_id = session.user_id
      WHERE session.id = ${session.id}::uuid AND session.user_id = ${id}::uuid
    `;
    if (image.now_us >= image.expires_us) throw new CatalogError(401, 'Authentication failed.');
    return image;
  });
}

export function createProfileImageRouter(storage?: MediaStorage) {
  const router = express.Router();
  router.get('/image', noStore, requireUserSession, endpoint(async (db, request, response) => {
    fields(request.query, []);
    rejectBody(request);
    const session: UserSession = response.locals.userSession;
    const original = await currentImage(db, session);
    if (!original.image_key) mediaUnavailable();
    await sendAsset(configuredAssetStorage(storage), response, 'avatars', session.user_id, original.image_key, async () => {
      const image = await currentImage(db, session);
      if (image.image_key !== original.image_key) mediaUnavailable();
      return { nowUs: image.now_us, untilUs: image.expires_us };
    });
  }));
  router.put('/image', noStore, requireUserSession, endpoint(async (db, request, response) => {
    fields(request.query, []);
    const session: UserSession = response.locals.userSession;
    const localStorage = configuredAssetStorage(storage);
    await storeAsset(localStorage, request, response, 'avatars', session.user_id, async (key, markWritten) => {
      const previous = await setImage(db, session, key, markWritten);
      if (previous && assetMediaType('avatars', session.user_id, previous)) await removeAssetQuietly(localStorage, previous);
    });
  }));
  router.delete('/image', noStore, requireUserSession, endpoint(async (db, request, response) => {
    fields(request.query, []);
    rejectBody(request);
    const session: UserSession = response.locals.userSession;
    const localStorage = configuredAssetStorage(storage);
    const previous = await setImage(db, session, null);
    if (previous && assetMediaType('avatars', session.user_id, previous)) await removeAssetQuietly(localStorage, previous);
    response.status(204).end();
  }));
  return router;
}
