'use server';

import { apiUrl } from '../homepage/api';

export type Season = { id: string; seasonNumber: number; path: string };
export type Episode = {
  id: string;
  title: string;
  episodeNumber: number | null;
  runtimeMinutes: number | null;
  access?: 'free' | 'subscription';
};

const slugPattern = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}-]{0,99}$/u;

export async function loadSeason(series: string, season: string): Promise<Episode[]> {
  if (!slugPattern.test(series) || !slugPattern.test(season)) throw new Error('Invalid season path.');
  const path = '/catalog/series/' + encodeURIComponent(series) + '/seasons/' + encodeURIComponent(season);
  const response = await fetch(apiUrl(path), {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Season unavailable.');
  const result: { episodes: Episode[] } = await response.json();
  return result.episodes;
}
