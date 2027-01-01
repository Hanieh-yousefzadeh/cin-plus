import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { CatalogError, fields, invalid, uuid } from '../catalog/input.ts';
import { missing } from '../catalog/service.ts';
import type { Database, Transaction } from '../user-auth/service.ts';
import type { MediaStorage } from './storage.ts';
import { lockPlayable, lockQueue } from './locking.ts';

import { videoEditions, videoResolutions } from './capabilities.ts';
export const mediaConflict = () => new CatalogError(409, 'Media operation conflicts with current state.');

export function uploadInput(value: unknown) {
  const body = fields(value, ['sizeBytes', 'edition', 'subtitleSourceId', 'resolutions']);
  if (typeof body.sizeBytes !== 'string' || !/^[1-9][0-9]{0,18}$/.test(body.sizeBytes)) invalid();
  const size = BigInt(body.sizeBytes);
  if (size > 9223372036854775807n) invalid();
  if (body.edition !== 'subtitle' && (typeof body.edition !== 'string' || !videoEditions.includes(body.edition))) invalid();
  const subtitle = body.subtitleSourceId === undefined ? null : uuid(body.subtitleSourceId);
  if ((body.edition === 'original_fa_burned') !== (subtitle !== null)) invalid();
  const requested = body.resolutions;
  let resolutions: number[] = [];
  if (requested !== undefined) {
    if (body.edition === 'subtitle' || !Array.isArray(requested) || !requested.length ||
      requested.length > videoResolutions.length || new Set(requested).size !== requested.length) invalid();
    resolutions = requested.map((resolution: unknown) => {
      if (typeof resolution !== 'number' || !videoResolutions.includes(resolution)) invalid();
      return resolution;
    });
  }
  return { size, edition: body.edition, subtitle, resolutions };
}

export function positiveEnv(name: string, fallback: number, max: number) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error('Invalid media operating configuration: ' + name);
  return value;
}

export async function beginUpload(tx: Transaction, playable: string, input: ReturnType<typeof uploadInput>) {
  await lockPlayable(tx, playable);
  if (input.subtitle && !await tx.sourceFile.findFirst({ where: {
    id: input.subtitle, playable_id: playable, upload: { edition_kind: 'subtitle' },
  } })) missing();
  await lockQueue(tx);
  const count = await tx.uploadSession.count({ where: { status: 'open', expires_at: { gt: new Date() } } });
  if (count >= positiveEnv('MEDIA_OPEN_UPLOADS', 32, 10_000)) {
    throw new CatalogError(503, 'Media upload capacity is temporarily unavailable.');
  }
  const partBytes = positiveEnv('MEDIA_PART_BYTES', 8 * 1024 * 1024, 128 * 1024 * 1024);
  if ((input.size + BigInt(partBytes) - 1n) / BigInt(partBytes) > 2147483647n) invalid();
  return tx.uploadSession.create({ data: {
    id: randomUUID(), playable_id: playable, size_expected: input.size, part_bytes: partBytes, status: 'open',
    edition_kind: input.edition, subtitle_source_id: input.subtitle, requested_resolutions: input.resolutions,
    expires_at: new Date(Date.now() + positiveEnv('MEDIA_UPLOAD_TTL_MS', 86_400_000, 2_147_483_647)),
  } });
}

export async function readUpload(db: Transaction, playable: string, id: string) {
  const upload = await db.uploadSession.findFirst({ where: { id, playable_id: playable }, include: {
    parts: { orderBy: { part_number: 'asc' } }, source: { select: { id: true } },
  } });
  if (!upload) missing();
  return upload;
}

export async function lockUpload(tx: Transaction, playable: string, id: string) {
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "UploadSession" WHERE id = ${id}::uuid AND playable_id = ${playable}::uuid FOR UPDATE
  `;
  if (!row) missing();
  return readUpload(tx, playable, id);
}

function open(upload: { status: string; expires_at: Date }) {
  if (upload.status !== 'open' || upload.expires_at <= new Date()) throw mediaConflict();
}

export async function stagePart(db: Database, storage: MediaStorage, playable: string, uploadId: string, part: number,
  length: string | undefined, input: Readable) {
  const upload = await readUpload(db, playable, uploadId);
  open(upload);
  const remaining = upload.size_expected - BigInt(part - 1) * BigInt(upload.part_bytes);
  const expected = remaining > BigInt(upload.part_bytes) ? upload.part_bytes : Number(remaining);
  if (expected <= 0 || length !== String(expected)) invalid();
  return { ...await storage.stage(uploadId, input, expected), bytes: expected };
}

export async function acceptPart(tx: Transaction, playable: string, id: string, part: number,
  staged: Awaited<ReturnType<typeof stagePart>>) {
  await lockPlayable(tx, playable);
  const upload = await lockUpload(tx, playable, id);
  open(upload);
  const duplicate = upload.parts.find(row => row.part_number === part);
  if (duplicate) {
    if (duplicate.checksum !== staged.checksum) throw mediaConflict();
    return false;
  }
  await tx.uploadPart.create({ data: { upload_id: id, part_number: part, size_bytes: staged.bytes,
    storage_part_ref: staged.key, checksum: staged.checksum } });
  return true;
}

export async function enqueue(tx: Transaction, release: string, source: string, scope: string,
  resolution?: number, predecessor?: string) {
  await lockQueue(tx);
  return tx.processingJob.create({ data: {
    id: randomUUID(), release_id: release, source_id: source, scope, resolution,
    predecessor_id: predecessor, status: 'queued',
  } });
}

export async function completeUpload(tx: Transaction, storage: MediaStorage, playable: string, id: string, timeout: number) {
  await lockPlayable(tx, playable);
  const upload = await lockUpload(tx, playable, id);
  if (upload.source) {
    const jobs = await tx.processingJob.findMany({ where: { source_id: upload.source.id, predecessor_id: null, resolution: null }, select: { id: true }, orderBy: { queue_number: 'asc' } });
    return { sourceId: upload.source.id, jobIds: jobs.map(job => job.id) };
  }
  open(upload);
  if (upload.parts.some((part, index) => part.part_number !== index + 1)
      || upload.parts.reduce((sum, part) => sum + BigInt(part.size_bytes), 0n) !== upload.size_expected) throw mediaConflict();
  const key = `sources/${id}/source`;
  await storage.assemble(upload.parts.map(part => part.storage_part_ref), key, upload.size_expected, timeout);
  const source = await tx.sourceFile.create({ data: {
    id: randomUUID(), upload_id: id, playable_id: playable, object_key: key, size_bytes: upload.size_expected,
  } });
  await tx.uploadSession.update({ where: { id }, data: { status: 'completed' } });
  let jobIds: string[] = [];
  if (upload.edition_kind !== 'subtitle') {
    const edition = await tx.videoEdition.upsert({
      where: { playable_id_edition_kind: { playable_id: playable, edition_kind: upload.edition_kind } },
      create: { id: randomUUID(), playable_id: playable, edition_kind: upload.edition_kind }, update: {},
    });
    const release = await tx.mediaRelease.create({ data: {
      id: randomUUID(), playable_id: playable, edition_id: edition.id, source_id: source.id,
      subtitle_source_id: upload.subtitle_source_id, status: 'preparing',
    } });
    const hls = await enqueue(tx, release.id, source.id, 'hls');
    const download = await enqueue(tx, release.id, source.id, 'download');
    jobIds = [hls.id, download.id];
  }
  return { sourceId: source.id, jobIds };
}
