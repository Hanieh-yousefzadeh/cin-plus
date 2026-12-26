import { notFound, redirect } from 'next/navigation';
import { apiUrl } from '../../../../../../features/homepage/api';

const slugPattern = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}-]{0,99}$/u;

export default async function SeasonPage({ params }: { params: Promise<{ series: string; season: string }> }) {
  const { series, season } = await params;
  if (!slugPattern.test(series) || !slugPattern.test(season)) notFound();
  const path = '/catalog/series/' + encodeURIComponent(series) + '/seasons/' + encodeURIComponent(season);
  const response = await fetch(apiUrl(path), { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (response.status === 404) notFound();
  if (!response.ok) throw new Error('Season unavailable.');
  const canonical = /^\/catalog\/series\/([^/]+)\/seasons\/([^/]+)$/.exec(new URL(response.url).pathname);
  if (!canonical) throw new Error('Invalid season URL.');
  redirect('/series/' + canonical[1] + '?season=' + canonical[2] + '#download');
}
