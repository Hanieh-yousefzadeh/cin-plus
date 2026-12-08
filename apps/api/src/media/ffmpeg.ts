import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFile, lstat, open } from 'node:fs/promises';
import { posix } from 'node:path';
import type { MediaStorage } from './storage.js';
import { inspectTransportStream } from './transport-stream.js';
import { blockChecksum, integrityBlocks, integrityKey, sealOutput } from './integrity.js';
import { positiveEnv } from './uploads.js';

const formatList = 'mov,matroska,avi,mpegts,webm';
const sourceOptions = ['-protocol_whitelist', 'file', '-format_whitelist', formatList, '-max_alloc', '268435456'];
const bitrate: Record<number, number> = { 480: 800, 720: 2000, 1080: 4000 };

function invoke(executable: 'ffmpeg' | 'ffprobe', args: string[], signal?: AbortSignal, cwd?: string) {
  return new Promise<string>((resolve, reject) => {
    const timeoutMs = positiveEnv('MEDIA_PROCESS_TIMEOUT_MS', 3_600_000, 2_147_483_647);
    const child = spawn(executable, args, { cwd, signal, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'ignore'] });
    const timeout = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    let processError: Error | undefined;
    let size = 0;
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 64 * 1024) child.kill('SIGKILL');
      else chunks.push(chunk);
    });
    child.once('error', error => { processError = error; });
    child.once('close', code => {
      clearTimeout(timeout);
      if (processError) reject(processError);
      else if (code === 0) resolve(Buffer.concat(chunks).toString('utf8'));
      else reject(new Error('Media executable failed.'));
    });
  });
}

export async function probe(storage: MediaStorage, key: string, signal?: AbortSignal) {
  const parsed = JSON.parse(await invoke('ffprobe', [
    '-v', 'error', ...sourceOptions, '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height:format=duration', '-of', 'json', storage.path(key),
  ], signal));
  const video = parsed.streams?.[0];
  const duration = Number(parsed.format?.duration ?? NaN);
  if (!Number.isInteger(video?.width) || video.width < 2 || !Number.isInteger(video?.height) || video.height < 480 ||
      !Number.isFinite(duration) || duration <= 0 || !Number.isSafeInteger(Math.round(duration * 1000))) {
    throw new Error('Unsupported video source.');
  }
  return { height: video.height as number, duration: BigInt(Math.round(duration * 1000)) };
}

async function readableSize(storage: MediaStorage, key: string) {
  const path = storage.path(key);
  const stats = await lstat(path, { bigint: true });
  if (!stats.isFile() || stats.size <= 0) throw new Error('Unreadable media output.');
  const handle = await open(path, 'r');
  try {
    const first = Buffer.alloc(1);
    const { bytesRead } = await handle.read(first, 0, 1, 0);
    if (bytesRead !== 1) throw new Error('Unreadable media output.');
  } finally {
    await handle.close();
  }
  return stats.size;
}

// FFmpeg produces non-fragmented fast-start MP4. Check the file framing again before an older asset is activated.
export async function inspectDownload(storage: MediaStorage, key: string, expected: bigint) {
  const size = await readableSize(storage, key);
  if (size !== expected || size > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Invalid download size.');
  const file = await open(storage.path(key), 'r');
  try {
    const header = Buffer.alloc(16);
    let offset = 0n;
    const kinds = new Set<string>();
    while (offset < size) {
      if (size - offset < 8n || (await file.read(header, 0, 8, Number(offset))).bytesRead !== 8) {
        throw new Error('Incomplete MP4 box.');
      }
      let length = BigInt(header.readUInt32BE(0));
      const kind = header.toString('ascii', 4, 8);
      if (length === 1n) {
        if (size - offset < 16n || (await file.read(header, 8, 8, Number(offset + 8n))).bytesRead !== 8) {
          throw new Error('Incomplete MP4 box.');
        }
        length = header.readBigUInt64BE(8);
        if (length < 16n) throw new Error('Invalid MP4 box.');
      }
      if (length < 8n || offset + length > size || (!offset && kind !== 'ftyp')) throw new Error('Invalid MP4 box.');
      kinds.add(kind);
      offset += length;
    }
    if (!kinds.has('moov') || !kinds.has('mdat')) throw new Error('Invalid MP4 media.');
  } finally {
    await file.close();
  }
}

export async function inspectVariant(storage: MediaStorage, key: string, seal = false) {
  let total = await readableSize(storage, key);
  if (total > 16n * 1024n * 1024n) throw new Error('Oversized HLS playlist.');
  const content = await readFile(storage.path(key), 'utf8');
  const lines = content.split(/\r?\n/).filter(Boolean);
  const segments = lines.filter(line => !line.startsWith('#'));
  if (lines[0] !== '#EXTM3U' || lines.at(-1) !== '#EXT-X-ENDLIST' || !segments.length ||
      lines.filter(line => line.startsWith('#EXTINF:')).length !== segments.length ||
      lines.some(line => line.startsWith('#EXT-X-KEY') || line.startsWith('#EXT-X-MAP') || line.startsWith('#EXT-X-BYTERANGE'))) {
    throw new Error('Invalid HLS playlist.');
  }
  const metadataKey = posix.join(posix.dirname(key), 'hls.sha256');
  const existingSeal = !seal && await storage.inspect(metadataKey);
  const fingerprint = createHash('sha256').update(content);
  const missing = new Map<string, string>();
  for (const segment of segments) {
    if (!/^[0-9]+\.ts$/.test(segment)) throw new Error('Invalid HLS segment key.');
    const segmentKey = posix.join(posix.dirname(key), segment);
    const file = await storage.openRead(segmentKey);
    if (!file) throw new Error('Incomplete HLS segment.');
    try {
      const blocks = integrityBlocks(file.stream());
      const digests: string[] = [];
      const sidecar = integrityKey(segmentKey);
      const writeSidecar = seal || (existingSeal && !await storage.inspect(sidecar));
      async function* transportBlocks() {
        for await (const block of blocks) {
          if (writeSidecar) digests.push(blockChecksum(block));
          yield block;
        }
      }
      const transport = await inspectTransportStream(transportBlocks());
      if (transport.size !== file.size) throw new Error('Incomplete HLS segment.');
      if (seal) await storage.write(sidecar, digests.join(''));
      else if (writeSidecar) missing.set(sidecar, digests.join(''));
      fingerprint.update(transport.checksum);
      total += file.size;
    } finally {
      await file.close();
    }
  }
  const digest = fingerprint.digest('hex');
  if (existingSeal &&
      (await readableSize(storage, metadataKey) !== 64n || await readFile(storage.path(metadataKey), 'utf8') !== digest)) {
    throw new Error('HLS segment integrity check failed.');
  }
  // Legacy sidecars can be reconstructed only after matching the original whole-variant seal.
  for (const [key, checksums] of missing) {
    try { await storage.write(key, checksums); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  if (seal) await storage.write(metadataKey, digest);
  return total;
}

export type Rendition = { resolution: number; key: string; size: bigint; duration: bigint };

export async function render(storage: MediaStorage, source: string, subtitle: string | undefined,
  root: string, scope: string, target: number | null, signal?: AbortSignal) {
  const { height, duration } = await probe(storage, source, signal);
  const resolutions = (target ? [target] : [480, 720, 1080]).filter(value => value <= height);
  if (!resolutions.length) throw new Error('Source cannot produce this quality.');
  await storage.prepare(root);
  if (subtitle) {
    const key = root + '/persian.srt';
    if (await readableSize(storage, subtitle) > 8n * 1024n * 1024n) throw new Error('Subtitle input too large.');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(storage.path(subtitle)));
    if (!/^\uFEFF?\s*1\s*\r?\n\d\d:\d\d:\d\d,\d{3} --> /u.test(text)) throw new Error('Invalid subtitle input.');
    await storage.write(key, text);
  }
  const outputs: Rendition[] = [];
  for (const resolution of resolutions) {
    const dir = root + '/' + resolution;
    await storage.prepare(dir);
    const key = dir + (scope === 'hls' ? '/stream.m3u8' : '/video.mp4');
    const filter = `scale=-2:${resolution}${subtitle ? ',subtitles=../persian.srt' : ''}`;
    const encode = [
      '-nostdin', '-v', 'error', '-y', ...sourceOptions, '-threads', '2', '-i', storage.path(source),
      '-filter_threads', '2', '-map', '0:v:0', '-map', '0:a:0?', '-vf', filter, '-c:v', 'libx264', '-threads', '2',
      '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-b:v', bitrate[resolution] + 'k', '-maxrate',
      bitrate[resolution] + 'k', '-bufsize', bitrate[resolution] * 2 + 'k', '-c:a', 'aac', '-b:a', '128k',
    ];
    const output = scope === 'hls'
      ? ['-force_key_frames', 'expr:gte(t,n_forced*4)', '-sc_threshold', '0', '-f', 'hls', '-hls_time', '4',
        '-hls_playlist_type', 'vod', '-hls_flags', 'independent_segments', '-hls_segment_filename', '%05d.ts', 'stream.m3u8']
      : ['-movflags', '+faststart', 'video.mp4'];
    await invoke('ffmpeg', [...encode, ...output], signal, storage.path(dir));
    if (scope === 'download') await probe(storage, key, signal);
    const size = scope === 'hls' ? await inspectVariant(storage, key, true) : await sealOutput(storage, key);
    outputs.push({ resolution, key, size, duration });
  }
  if (subtitle) await storage.remove(root + '/persian.srt');
  return outputs;
}

export async function writeMaster(storage: MediaStorage, key: string, variants: { resolution: number; key: string }[]) {
  const directory = posix.dirname(key);
  const entries = variants.sort((a, b) => a.resolution - b.resolution).map(({ resolution, key: playlist }) => {
    const relative = posix.relative(directory, playlist);
    if (!/^[a-f0-9-]+\/(480|720|1080)\/stream\.m3u8$/.test(relative)) throw new Error('Invalid HLS master entry.');
    return `#EXT-X-STREAM-INF:BANDWIDTH=${(bitrate[resolution] + 128) * 1000}\n${relative}`;
  });
  await storage.write(key, ['#EXTM3U', '#EXT-X-VERSION:6', '#EXT-X-INDEPENDENT-SEGMENTS', ...entries, ''].join('\n'));
}

export async function masterPlaylists(storage: MediaStorage, key: string) {
  const size = await readableSize(storage, key);
  if (size > 64n * 1024n) throw new Error('Invalid HLS master.');
  return parseMasterPlaylist(await readFile(storage.path(key), 'utf8'), key).map(entry => entry.key);
}

export function parseMasterPlaylist(content: string, key: string) {
  const lines = content.split(/\r?\n/).filter(Boolean);
  const variants = lines.filter(line => !line.startsWith('#') || line.startsWith('#EXT-X-STREAM-INF:'));
  if (lines.some(line => line.startsWith('#') && !/^#(?:EXTM3U|EXT-X-VERSION:6|EXT-X-INDEPENDENT-SEGMENTS|EXT-X-STREAM-INF:.*)$/.test(line))) {
    throw new Error('Invalid HLS master tag.');
  }
  if (lines[0] !== '#EXTM3U' || !variants.length || variants.length % 2) throw new Error('Invalid HLS master.');
  const playlists = [];
  for (let index = 0; index < variants.length; index += 2) {
    if (!/^#EXT-X-STREAM-INF:BANDWIDTH=[1-9][0-9]*$/.test(variants[index])
        || !/^[a-f0-9-]+\/(480|720|1080)\/stream\.m3u8$/.test(variants[index + 1])) throw new Error('Invalid HLS master entry.');
    playlists.push({ key: posix.join(posix.dirname(key), variants[index + 1]), tag: variants[index] });
  }
  if (new Set(playlists.map(entry => entry.key)).size !== playlists.length) throw new Error('Invalid HLS master.');
  return playlists;
}

export async function inspectMaster(storage: MediaStorage, key: string, expected: string[]) {
  const playlists = await masterPlaylists(storage, key);
  if (playlists.length !== expected.length || expected.some(playlist => !playlists.includes(playlist))) {
    throw new Error('Invalid HLS master.');
  }
}
