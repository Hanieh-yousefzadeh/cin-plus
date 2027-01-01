export const playbackQualities = [1080, 720, 480] as const;
export type PlaybackQuality = (typeof playbackQualities)[number];
export const playbackKinds = ['movies', 'series'] as const;
export type PlaybackKind = (typeof playbackKinds)[number];

export function isPlaybackQuality(value: unknown): value is PlaybackQuality {
  return playbackQualities.some(quality => quality === value);
}

export function isPlaybackKind(value: unknown): value is PlaybackKind {
  return playbackKinds.some(kind => kind === value);
}

export function readPlaybackQuality(data: unknown, kind: PlaybackKind): PlaybackQuality | null {
  const quality = data && typeof data === 'object' && kind in data ? Reflect.get(data, kind) : null;
  return isPlaybackQuality(quality) ? quality : null;
}
