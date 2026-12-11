import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, rmdir, lstat, writeFile, type FileHandle } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, relative, sep } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { CatalogError } from '../catalog/input.ts';

export const stagedPartTimeoutMs = 300_000;

export interface MediaRead {
  readonly size: bigint;
  stream(range?: { start: number; end: number }): Readable;
  close(): Promise<void>;
}

export interface MediaStorage {
  path(key: string): string;
  stage(upload: string, input: Readable, length: number): Promise<{ key: string; checksum: string }>;
  assemble(parts: string[], key: string, expected: bigint, timeout: number): Promise<void>;
  remove(key: string): Promise<void>;
  removeEmpty(key: string): Promise<void>;
  prepare(key: string): Promise<void>;
  list(key: string): Promise<string[]>;
  inspect(key: string): Promise<{ bytes: bigint; modified: number; directory: boolean } | null>;
  write(key: string, value: string): Promise<void>;
  openRead(key: string): Promise<MediaRead | null>;
}

export class LocalMediaStorage implements MediaStorage {
  private readonly root: string;

  constructor(root: string) {
    this.root = root;
    if (!isAbsolute(root)) throw new Error('MEDIA_ROOT must be an absolute private storage path.');
    const fromRepository = relative(process.cwd(), resolve(root));
    if (!fromRepository || (!fromRepository.startsWith('..' + sep) && fromRepository !== '..' && !isAbsolute(fromRepository))) {
      throw new Error('MEDIA_ROOT must be outside the application directory.');
    }
  }

  path(key: string) {
    if (!/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*(?:\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*)*$/.test(key)) {
      throw new Error('Invalid private storage key.');
    }
    return resolve(this.root, key);
  }

  async openRead(key: string): Promise<MediaRead | null> {
    const parts = this.path(key).split('/').filter(Boolean);
    const name = parts.pop();
    if (!name) return null;
    const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
    let directory: FileHandle | undefined;
    let file: FileHandle | undefined;
    try {
      // Pin every directory so replacement or a symlink cannot redirect a later open.
      directory = await open('/', directoryFlags);
      for (const part of parts) {
        const parent = directory;
        directory = await open('/proc/self/fd/' + parent.fd + '/' + part, directoryFlags);
        await parent.close();
      }
      file = await open('/proc/self/fd/' + directory.fd + '/' + name,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = await file.stat({ bigint: true });
      if (!stat.isFile() || stat.size <= 0n || stat.size > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      const handle = file;
      file = undefined;
      return {
        size: stat.size,
        stream: range => handle.createReadStream({ ...range, autoClose: false, highWaterMark: 64 * 1024 }),
        close: () => handle.close(),
      };
    } catch (error) {
      if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) return null;
      throw error;
    } finally {
      await Promise.all([directory?.close(), file?.close()]);
    }
  }

  async prepare(key: string) {
    await mkdir(this.path(key), { recursive: true, mode: 0o700 });
  }

  async list(key: string) {
    try { return await readdir(this.path(key)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  async inspect(key: string) {
    try {
      const info = await lstat(this.path(key), { bigint: true });
      if (!info.isFile() && !info.isDirectory()) return null;
      return { bytes: info.isFile() ? info.size : 0n, modified: Number(info.mtimeMs), directory: info.isDirectory() };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async write(key: string, value: string) {
    await writeFile(this.path(key), value, { flag: 'wx', mode: 0o600 });
  }

  async remove(key: string) {
    await rm(this.path(key), { recursive: true, force: true });
  }

  async removeEmpty(key: string) {
    try { await rmdir(this.path(key)); }
    catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    }
  }

  async stage(upload: string, input: Readable, length: number) {
    const dir = `uploads/${upload}`;
    const key = dir + '/' + randomUUID();
    const hash = createHash('sha256');
    let bytes = 0;
    await this.prepare(dir);
    try {
      await pipeline(input, new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length;
          if (bytes > length) callback(new CatalogError(400, 'Invalid media part length.'));
          else { hash.update(chunk); callback(null, chunk); }
        },
      }), createWriteStream(this.path(key), { flags: 'wx', mode: 0o600 }),
      { signal: AbortSignal.timeout(stagedPartTimeoutMs) });
      if (bytes !== length) throw new CatalogError(400, 'Invalid media part length.');
      return { key, checksum: hash.digest('hex') };
    } catch (error) {
      await this.remove(key);
      throw error;
    }
  }

  async assemble(parts: string[], key: string, expected: bigint, timeout: number) {
    const target = this.path(key);
    const expires = Date.now() + timeout;
    const temp = target + '.' + expires + '.' + randomUUID();
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    const storage = this;
    let bytes = 0n;
    async function* chunks() {
      for (const part of parts) {
        for await (const block of createReadStream(storage.path(part))) {
          bytes += BigInt(block.length);
          yield block;
        }
      }
    }
    try {
      await pipeline(chunks(), createWriteStream(temp, { flags: 'wx', mode: 0o600 }), { signal: AbortSignal.timeout(timeout) });
      if (bytes !== expected || !(await lstat(temp)).isFile()) throw new CatalogError(409, 'Incomplete media upload.');
      await rename(temp, target);
    } finally {
      await rm(temp, { force: true });
    }
  }
}

export function mediaStorageFromEnvironment() {
  return process.env.MEDIA_ROOT ? new LocalMediaStorage(process.env.MEDIA_ROOT) : undefined;
}
