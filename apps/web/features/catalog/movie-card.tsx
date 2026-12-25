import { Artwork } from '../homepage/artwork';
import { MovieLink, titleDetailsHref } from './movie-link';

export function westernDigits(text: string) {
  return text.replace(/[\u0660-\u0669\u06f0-\u06f9]/gu, digit => {
    const code = digit.charCodeAt(0);
    return String(code - (code >= 0x06f0 ? 0x06f0 : 0x0660));
  });
}

export type MovieCardData = {
  id: string;
  title: string;
  year: number | null;
  imageKey: string | null;
  genres: { id: string; name: string }[];
  path?: string;
};

export function MovieCard({ movie, imdbScore }: { movie: MovieCardData; imdbScore?: number | null }) {
  return <li className="group min-w-0" tabIndex={!titleDetailsHref(movie.path) && movie.genres.length ? 0 : undefined}>
          <MovieLink path={movie.path}>
          <div className="relative aspect-194/250 overflow-hidden rounded-2xl">
            <Artwork src={movie.imageKey ? `/assets/items/${movie.id}` : undefined} sizes="(min-width: 1024px) 194px, (min-width: 640px) 30vw, 45vw" />
            {movie.genres.length > 0 && <ul className="absolute inset-0 flex flex-wrap content-center justify-center gap-2 overflow-auto bg-black/75 p-3 text-center text-xs opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 motion-safe:transition-opacity sm:text-sm">
              {movie.genres.map(genre => <li key={genre.id} className="western-digits rounded border border-white/80 px-2 py-1.5">{westernDigits(genre.name)}</li>)}
            </ul>}
          </div>
          <p dir="auto" className="mt-4 wrap-anywhere text-center text-sm leading-loose font-medium line-clamp-1">
            <bdi className="western-digits">{westernDigits(movie.title)}</bdi>{movie.year !== null && <> <bdi className="font-[Arial,sans-serif] text-neutral-400">{movie.year}</bdi></>}
          </p>
          {imdbScore != null && <p className="flex items-center justify-center gap-2 text-sm"><bdi className="rounded bg-[#e7c322] px-2 py-1 font-bold text-black">IMDb</bdi><bdi>{imdbScore}/10</bdi></p>}
          </MovieLink>
        </li>;
}
