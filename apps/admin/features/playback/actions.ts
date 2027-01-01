'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { isPlaybackKind, isPlaybackQuality, type PlaybackKind, type PlaybackQuality } from '../../../../shared/playback-settings';
import { adminSessionCookie, apiRequest, bearer } from '../../lib/server/api';

export async function savePlaybackQuality(kind: PlaybackKind, quality: PlaybackQuality) {
  if (!isPlaybackKind(kind) || !isPlaybackQuality(quality)) return false;
  const token = (await cookies()).get(adminSessionCookie)?.value;
  if (!token) redirect('/login');
  const response = await apiRequest('/admin/playback-settings', {
    method: 'PUT',
    headers: { ...bearer(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, quality }),
  }).catch(() => null);
  if (response?.status === 401) redirect('/login');
  if (response?.status !== 204) return false;
  revalidatePath('/playback');
  return true;
}
