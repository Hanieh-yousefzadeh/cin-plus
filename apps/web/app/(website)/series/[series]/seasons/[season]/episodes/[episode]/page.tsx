import { SeriesPlayer } from '../../../../../../../../features/series/series-player';
import { loadEpisodePlayer } from '../../../../../../../../features/series/series-player-data';

export default async function EpisodePlayerPage({ params, searchParams }: {
  params: Promise<{ series: string; season: string; episode: string }>;
  searchParams: Promise<{ edition?: string | string[] }>;
}) {
  const [{ series, season, episode }, query] = await Promise.all([params, searchParams]);
  const edition = query.edition === 'persian_dubbed' || query.edition === 'original_fa_burned' ? query.edition : undefined;
  const context = await loadEpisodePlayer(series, season, episode, edition);
  return <SeriesPlayer key={context.id + ':' + edition} context={context} edition={edition} />;
}
