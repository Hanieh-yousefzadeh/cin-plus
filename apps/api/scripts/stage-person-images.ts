import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { dirname, extname, isAbsolute, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { assetMediaType, imageLimit } from '../src/media/assets.ts';
import { LocalMediaStorage } from '../src/media/storage.ts';
import { validateAttachment } from '../src/support/file-content.ts';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const formats = new Map([
  ['.png', ['PNG', 'png']], ['.jpg', ['JPEG', 'jpeg']],
  ['.jpeg', ['JPEG', 'jpeg']], ['.webp', ['WEBP', 'webp']],
] as const);

// Paths are relative to the manifest. Permission records the operator's reuse authorization.
type Entry = { personId: string; file: string; source: string; permission: string };

function isEntry(value: unknown): value is Entry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.personId === 'string' && uuid.test(entry.personId)
    && typeof entry.file === 'string' && Boolean(entry.file.trim())
    && !/^[a-z][a-z+.-]*:\/\//i.test(entry.file)
    && typeof entry.source === 'string' && Boolean(entry.source.trim())
    && typeof entry.permission === 'string' && Boolean(entry.permission.trim());
}

export async function stagePersonImages(manifestPath: string, mediaRoot: string, apply = false) {
  const manifest: unknown = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (!Array.isArray(manifest) || !manifest.length || !manifest.every(isEntry)) {
    throw new Error('Expected a non-empty JSON array with personId, local file, source, and permission.');
  }
  if (new Set(manifest.map(entry => entry.personId)).size !== manifest.length) {
    throw new Error('Duplicate Person IDs in manifest.');
  }
  if (!isAbsolute(mediaRoot) || !(await lstat(mediaRoot)).isDirectory()) {
    throw new Error('MEDIA_ROOT must be an existing absolute directory.');
  }
  const root = await realpath(mediaRoot);
  const storage = new LocalMediaStorage(root);
  async function checkDirectory(key: string) {
    try {
      const directory = storage.path(key);
      if (!(await lstat(directory)).isDirectory() || await realpath(directory) !== directory) {
        throw new Error('Redirected or invalid storage directory.');
      }
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    }
  }
  const results = [];
  for (const entry of manifest) {
    try {
      const source = resolve(dirname(manifestPath), entry.file);
      const suffix = extname(source).toLowerCase();
      const format = [...formats].find(([extension]) => extension === suffix)?.[1];
      if (!format) throw new Error('Expected PNG, JPEG, or WebP.');
      const stat = await lstat(source);
      if (!stat.isFile() || !stat.size || stat.size > imageLimit) {
        throw new Error('Expected a regular image file of at most 5 MB.');
      }
      const bytes = await readFile(source);
      await validateAttachment(source, format[0]);
      if (!bytes.equals(await readFile(source))) throw new Error('Source changed during validation.');
      const checksum = createHash('sha256').update(bytes).digest('hex');
      const owner = `assets/people/${entry.personId}`;
      for (const directory of ['assets', 'assets/people', owner]) await checkDirectory(directory);
      const existing = async () => {
        const files = await storage.list(owner);
        const keys = files.map(file => owner + '/' + file).filter(key => assetMediaType('people', entry.personId, key));
        if (!keys.length) return undefined;
        if (keys.length !== 1) throw new Error('Multiple owner images exist. Review the existing files.');
        const file = await storage.openRead(keys[0]);
        if (!file) throw new Error('Existing owner image is unreadable.');
        try {
          if (file.size !== BigInt(bytes.length)) throw new Error('Existing owner image differs.');
          const hash = createHash('sha256');
          for await (const chunk of file.stream()) hash.update(chunk);
          if (hash.digest('hex') !== checksum) throw new Error('Existing owner image differs.');
          return keys[0];
        } finally { await file.close(); }
      };
      let key = await existing();
      let status = key ? 'reused' : 'ready';
      if (apply && !key) {
        await checkDirectory('uploads');
        await checkDirectory('uploads/assets');
        await storage.prepare(owner);
        const lock = owner + '/stage-person-image.lock';
        await storage.write(lock, 'Person image staging in progress.');
        const upload = 'assets/' + randomUUID();
        try {
          key = await existing();
          if (key) status = 'reused';
          else {
            const staged = await storage.stage(upload, Readable.from([bytes]), bytes.length);
            if (staged.checksum !== checksum) throw new Error('Staged checksum differs.');
            const target = owner + '/' + randomUUID() + '.' + format[1];
            await storage.assemble([staged.key], target, BigInt(bytes.length), 30_000);
            key = await existing();
            if (key !== target) throw new Error('Stored image verification failed.');
            status = 'staged';
          }
        } finally {
          try { await storage.remove('uploads/' + upload); }
          finally { await storage.remove(lock); }
        }
      }
      results.push({ personId: entry.personId, source: entry.source, permission: entry.permission, status, image_key: key ?? null, sha256: checksum });
    } catch (error) {
      const reason = error instanceof Error && !('code' in error) ? error.message
        : error instanceof Error && 'code' in error ? String(error.code) : 'Unknown error';
      results.push({ personId: entry.personId, status: 'failed', reason });
    }
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [manifest, flag, extra] = process.argv.slice(2);
    if (!manifest || (flag && flag !== '--apply') || extra || !process.env.MEDIA_ROOT) {
      throw new Error('Usage: node --env-file=.env apps/api/scripts/stage-person-images.ts <manifest.json> [--apply]');
    }
    const results = await stagePersonImages(manifest, process.env.MEDIA_ROOT, flag === '--apply');
    console.log(JSON.stringify(results, null, 2));
    if (results.some(result => result.status === 'failed')) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Person image staging failed.');
    process.exitCode = 1;
  }
}
