import { SeriesPlayer } from '../../../../../features/series/series-player';
import { loadTitlePlayer } from '../../../../../features/series/series-player-data';

export default async function SeriesTrailerPage({ params }: { params: Promise<{ series: string }> }) {
  const { series } = await params;
  const context = await loadTitlePlayer('series', series, true);
  return <SeriesPlayer key={context.id} context={context} />;
}
