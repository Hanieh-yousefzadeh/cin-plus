import { notFound } from 'next/navigation';
import { SeriesPlayer } from '../../../../../features/series/series-player';
import { loadTitlePlayer } from '../../../../../features/series/series-player-data';

export default async function MoviePlayerPage({ params, searchParams }: {
  params: Promise<{ movie: string; playback: string }>;
  searchParams: Promise<{ edition?: string | string[] }>;
}) {
  const [{ movie, playback }, query] = await Promise.all([params, searchParams]);
  if (playback !== 'watch' && playback !== 'trailer') notFound();
  const edition = query.edition === 'persian_dubbed' || query.edition === 'original_fa_burned' ? query.edition : undefined;
  const context = await loadTitlePlayer('movies', movie, playback === 'trailer');
  return <SeriesPlayer key={context.id + ':' + playback + ':' + edition} context={context} edition={edition} />;
}
