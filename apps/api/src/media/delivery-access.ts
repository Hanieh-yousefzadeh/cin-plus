import { CatalogError } from '../catalog/input.ts';
import { visible } from '../catalog/public.ts';
import { bearerToken } from '../session-token.ts';
import { activeSubscriptionEnd } from '../subscription-periods/service.ts';
import { findCurrentUserSession, type Database } from '../user-auth/service.ts';

export type DeliveryTarget = { itemId: string; editionId: string; releaseId: string };
export type DeliveryKind = 'hls' | 'download';

export function deliveryToken(header: string | undefined) {
  if (header === undefined) return undefined;
  const token = bearerToken(header);
  if (!token) throw new CatalogError(401, 'Authentication failed.');
  return token;
}

export function mediaUnavailable(): never {
  throw new CatalogError(404, 'Media is unavailable.');
}

export function loadDelivery(db: Database, target: DeliveryTarget, kind: DeliveryKind, token: string | undefined) {
  return db.$transaction(async tx => {
    const edition = await tx.videoEdition.findFirst({
      where: { id: target.editionId, playable_id: target.itemId, active_release_id: target.releaseId },
      include: { active: { include: { hls: true, qualities: { include: { download: true },
        where: { enabled: true, deleted_at: null }, orderBy: { resolution: 'asc' } } } },
        playable: { include: { item: true, season: { include: { series: { include: { item: true } } } } } } },
    });
    const release = edition?.active;
    if (!edition || !release || release.status !== 'active' || release.playable_id !== target.itemId) mediaUnavailable();
    const { playable } = edition;
    if (!visible(playable.item) || (playable.season && (!visible(playable.season) || !visible(playable.season.series.item)))) {
      mediaUnavailable();
    }
    if (kind === 'hls' && (playable.republish_required || release.hls?.health !== 'healthy')) mediaUnavailable();
    const qualities = release.qualities.filter(row => kind === 'hls'
      ? row.hls_status === 'ready' && row.hls_playlist_key !== null && row.hls_package_id === release.hls?.id
      : row.download_status === 'ready' && row.download !== null);
    if (!qualities.length) mediaUnavailable();

    const session = token ? await findCurrentUserSession(tx, token) : undefined;
    if ((token || playable.access_level === 'subscription') && !session) throw new CatalogError(401, 'Authentication failed.');
    const [{ now_us }] = await tx.$queryRaw<{ now_us: bigint }[]>`
      SELECT (extract(epoch FROM clock_timestamp()) * 1000000)::bigint AS now_us
    `;
    let untilUs = session?.expires_us ?? null;
    if (untilUs !== null && untilUs <= now_us) throw new CatalogError(401, 'Authentication failed.');
    if (playable.access_level === 'subscription' && session) {
      const end = await activeSubscriptionEnd(tx, session.user_id, now_us);
      if (end === null) throw new CatalogError(403, 'An active subscription is required.');
      if (untilUs === null || end < untilUs) untilUs = end;
    }
    return { qualities, masterKey: release.hls?.manifest_key, untilUs, nowUs: now_us };
  }, { isolationLevel: 'RepeatableRead' });
}
