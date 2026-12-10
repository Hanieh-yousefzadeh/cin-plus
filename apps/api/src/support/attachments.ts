import { createHash, randomUUID } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { finished, pipeline } from 'node:stream/promises';
import Busboy from 'busboy';
import type { ErrorRequestHandler, Request, Response } from 'express';
import { CatalogError, fields, invalid, number } from '../catalog/input.ts';
import { Prisma, type SupportFileFormat } from '../generated/prisma/client.ts';
import type { MediaStorage } from '../media/storage.ts';
import type { Database, Transaction } from '../user-auth/service.ts';
import { attachmentFormat, formats, mimeTypes, validateAttachment } from './file-content.ts';

export const maxAttachments = 3;
export const maxMessageBytes = 30_000_000;
const maxMultipartBytes = maxMessageBytes + 128 * 1024;

export const attachmentSummary = { id: true, format: true, mime_type: true, size_bytes: true } as const;
const settingsFields = { formats: true, max_file_bytes: true } as const;
export type AttachmentInput = { id: string; object_key: string; format: SupportFileFormat; mime_type: string; size_bytes: number; digest: string };
type AttachmentSettings = { formats: SupportFileFormat[]; max_file_bytes: number };

class AttachmentLimit extends Error {}

export function attachmentSettingsInput(value: unknown) {
  const input = fields(value, ['formats', 'max_file_bytes']);
  if (input.formats === undefined && input.max_file_bytes === undefined) invalid();
  let allowed: SupportFileFormat[] | undefined;
  if (input.formats !== undefined) {
    const candidates: unknown = input.formats;
    if (!Array.isArray(candidates) || candidates.length > formats.length || new Set(candidates).size !== candidates.length
      || !candidates.every(format => formats.includes(format))) invalid();
    allowed = candidates as SupportFileFormat[];
  }
  return {
    formats: allowed,
    max_file_bytes: input.max_file_bytes === undefined ? undefined : number(input.max_file_bytes, 1, maxMessageBytes),
  };
}

export async function attachmentSettings(tx: Database | Transaction) {
  return tx.supportAttachmentSettings.findUniqueOrThrow({ where: { id: 1 }, select: settingsFields });
}

export async function setAttachmentSettings(tx: Transaction, input: ReturnType<typeof attachmentSettingsInput>) {
  return tx.supportAttachmentSettings.update({ where: { id: 1 }, data: input, select: settingsFields });
}

export async function checkAttachmentPolicy(tx: Transaction, files: AttachmentInput[]) {
  if (!files.length) return;
  const [settings] = await tx.$queryRaw<AttachmentSettings[]>`
    SELECT formats::text[] AS formats, max_file_bytes FROM "SupportAttachmentSettings" WHERE id = 1 FOR SHARE
  `;
  for (const file of files) {
    if (file.size_bytes > settings.max_file_bytes) throw new AttachmentLimit();
    if (!settings.formats.includes(file.format)) throw new CatalogError(400, 'Support attachment format is disabled.');
  }
}

async function parseMultipart(req: Request, storage: MediaStorage, folder: string, settings: AttachmentSettings, allowedFields: readonly string[]) {
  let parser: ReturnType<typeof Busboy>;
  try {
    parser = Busboy({ headers: req.headers, preservePath: true, limits: {
      fieldSize: 64 * 1024, fields: allowedFields.length, files: maxAttachments,
      parts: maxAttachments + allowedFields.length + 1, fileSize: settings.max_file_bytes + 1,
    } });
  } catch {
    throw new CatalogError(400, 'Invalid support multipart request.');
  }
  const fields: Record<string, string> = Object.create(null);
  const pending: Promise<AttachmentInput | null>[] = [];
  let fileError: Error | undefined;
  let payloadBytes = 0;
  let aggregate = 0;

  const cancel = (error: Error) => {
    fileError ??= error;
    queueMicrotask(() => parser.destroy(fileError));
  };
  const bytes = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      payloadBytes += chunk.length;
      if (payloadBytes > maxMultipartBytes) callback(new AttachmentLimit());
      else callback(null, chunk);
    },
  });
  const onAbort = () => cancel(new CatalogError(400, 'Incomplete support upload.'));
  req.on('aborted', onAbort);
  req.on('error', onAbort);
  bytes.on('error', cancel);
  parser.on('partsLimit', () => cancel(new AttachmentLimit()));
  parser.on('filesLimit', () => cancel(new AttachmentLimit()));
  parser.on('fieldsLimit', () => cancel(new CatalogError(400, 'Invalid support multipart fields.')));
  parser.on('field', (name, value, info) => {
    if (!allowedFields.includes(name) || name in fields || info.nameTruncated || info.valueTruncated) {
      cancel(new CatalogError(400, 'Invalid support multipart fields.'));
    } else fields[name] = value;
  });

  parser.on('file', (name, stream, info) => {
    const id = randomUUID();
    const key = folder + '/' + id;
    let size = 0;
    const digest = createHash('sha256');
    // Consume all file streams even when a different part fails.
    const write = async () => {
      if (name !== 'attachments') invalid();
      const format = attachmentFormat(info.filename ?? '');
      if (!settings.formats.includes(format)) throw new CatalogError(400, 'Support attachment format is disabled.');
      await pipeline(stream, new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          size += chunk.length;
          aggregate += chunk.length;
          if (size > settings.max_file_bytes || aggregate > maxMessageBytes) callback(new AttachmentLimit());
          else { digest.update(chunk); callback(null, chunk); }
        },
      }), createWriteStream(storage.path(key), { flags: 'wx', mode: 0o600 }));
      if (stream.truncated) throw new AttachmentLimit();
      return { id, object_key: key, format, mime_type: mimeTypes[format], size_bytes: size, digest: digest.digest('hex') };
    };
    // Busboy may destroy an unfinished stream before pipeline has attached listeners.
    stream.on('error', cancel);
    pending.push(write().catch((error: Error) => {
      cancel(error);
      stream.resume();
      return null;
    }));
  });

  const complete = finished(parser, { cleanup: true });
  req.pipe(bytes).pipe(parser);
  try {
    await complete;
  } catch {
    throw fileError ?? new CatalogError(400, 'Invalid support multipart request.');
  } finally {
    req.unpipe(bytes);
    bytes.unpipe(parser);
    bytes.destroy();
    if (!req.readableEnded) req.resume();
    req.off('aborted', onAbort);
    req.off('error', onAbort);
    await Promise.all(pending);
  }
  if (fileError) throw fileError;
  const files = (await Promise.all(pending)).filter(file => file !== null);
  return { fields, files };
}

export const supportAttachmentErrors: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (error instanceof AttachmentLimit) {
    response.status(413).json({ error: 'Support attachment upload exceeds the allowed limits.' });
  } else next(error);
};


type FinishAttachmentWrite = <T>(write: Promise<T>, referencesFiles?: (result: T) => boolean) => Promise<T>;

function isRollbackSqlState(code: unknown) {
  return typeof code === 'string' && (/^23[0-9A-Z]{3}$/.test(code)
    || code === '40001' || code === '40P01' || code === '25P02');
}

function commitRejected(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // At COMMIT these errors describe rejected SQL or a rolled-back transaction.
    if (['P2002', 'P2003', 'P2004', 'P2011', 'P2034'].includes(error.code)) return true;
    if (error.code === 'P2010' && isRollbackSqlState(error.meta?.code)) return true;
    // Prisma reports an expired transaction with these fields if the timeout
    // closed it before COMMIT. A generic P2028 has no such guarantee.
    if (error.code === 'P2028' && error.meta?.operation === 'commit'
      && typeof error.meta.timeout === 'number' && typeof error.meta.timeTaken === 'number') return true;
  }
  if (error instanceof Error && error.name === 'DriverAdapterError') {
    const cause = error.cause;
    return !!cause && typeof cause === 'object' && 'originalCode' in cause && isRollbackSqlState(cause.originalCode);
  }
  return false;
}

async function cleanStaging(remove: () => Promise<void>) {
  try { await remove(); }
  catch { console.error('Support attachment staging cleanup failed.'); }
}

export async function withMessageInput<T>(
  db: Database, req: Request, storage: MediaStorage | undefined,
  write: (value: unknown, files: AttachmentInput[], finishWrite: FinishAttachmentWrite) => Promise<T>,
  options: {
    allowedFields?: readonly string[];
    replay?: (value: unknown, files: AttachmentInput[]) => Promise<T | undefined>;
    discard?: (result: T) => boolean;
  } = {},
) {
  if (!req.is('multipart/form-data')) return write(req.body, [], operation => operation);
  if (!storage) throw new CatalogError(503, 'Support attachment storage is unavailable.');
  if (req.get('content-encoding') && req.get('content-encoding') !== 'identity') invalid();
  const folder = 'support/' + randomUUID();
  // Retries must still work after settings change. Bound staging by system
  // limits and apply current settings to new messages before validation and commit.
  const settings = options.replay
    ? { formats: [...formats], max_file_bytes: maxMessageBytes }
    : await attachmentSettings(db);
  let commitPossible = false;
  try {
    await storage.prepare(folder);
    const { fields, files } = await parseMultipart(req, storage, folder, settings, options.allowedFields ?? ['body']);
    const replayed = await options.replay?.(fields, files);
    if (replayed !== undefined) {
      await cleanStaging(() => storage.remove(folder));
      return replayed;
    }
    for (const file of files) await validateAttachment(storage.path(file.object_key), file.format);
    // The route calls this inside the interactive transaction. Callback errors
    // roll back without issuing COMMIT. After a successful callback, a transport
    // failure could hide a successful commit.
    const finishWrite: FinishAttachmentWrite = async (operation, referencesFiles) => {
      const result = await operation;
      commitPossible = files.length > 0 && (referencesFiles?.(result) ?? true);
      return result;
    };
    const result = await write(fields, files, finishWrite);
    if (options.discard?.(result)) await cleanStaging(() => storage.remove(folder));
    else if (!files.length) await cleanStaging(() => storage.removeEmpty(folder));
    return result;
  } catch (error) {
    // A rejected COMMIT is safe to clean up. Keep files private when only
    // the outcome of COMMIT is unknown.
    if (!commitPossible || commitRejected(error)) {
      await cleanStaging(() => storage.remove(folder));
    }
    throw error;
  }
}

export async function findAttachment(tx: Transaction, ticketId: string, id: string, owner?: string) {
  const attachment = await tx.supportAttachment.findFirst({
    where: { id, message: { conversation_id: ticketId, conversation: { owner_user_id: owner } } },
    select: { ...attachmentSummary, object_key: true },
  });
  if (!attachment) throw new CatalogError(404, 'Support attachment not found.');
  return attachment;
}

export async function streamAttachment(response: Response, storage: MediaStorage | undefined,
  attachment: Awaited<ReturnType<typeof findAttachment>>,
) {
  if (!storage) throw new CatalogError(503, 'Support attachment storage is unavailable.');
  const file = await open(storage.path(attachment.object_key), constants.O_RDONLY | constants.O_NOFOLLOW)
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ELOOP') throw new CatalogError(404, 'Support attachment not found.');
      throw error;
    });
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size !== attachment.size_bytes) throw new CatalogError(404, 'Support attachment not found.');
    response.set({
      'Content-Type': mimeTypes[attachment.format], 'Content-Disposition': `attachment; filename="attachment-${attachment.id}.${attachment.format.toLowerCase()}"`,
      'Content-Length': String(attachment.size_bytes), 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    await pipeline(file.createReadStream({ autoClose: false }), response);
  } finally {
    await file.close();
  }
}
