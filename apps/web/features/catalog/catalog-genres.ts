export const catalogGenreSlugs = {
  drama: 'درام', comedy: 'کمدی', romance: 'عاشقانه', action: 'اکشن', crime: 'جنایی',
  horror: 'ترسناک', thriller: 'هیجان‌انگیز', 'science-fiction': 'علمی‌تخیلی', animation: 'انیمیشن',
} as const;

export const catalogGenres = Object.entries(catalogGenreSlugs);

export function catalogGenreHref(pathname: '/movies' | '/series', genre: { id: string; name: string }) {
  const entry = catalogGenres.find(([, label]) => label === genre.name);
  return entry ? `${pathname}/genre/${entry[0]}` : `${pathname}?${new URLSearchParams({ genre: genre.id })}`;
}
