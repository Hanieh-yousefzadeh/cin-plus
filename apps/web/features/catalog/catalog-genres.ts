export const catalogGenreSlugs = {
  drama: 'درام', comedy: 'کمدی', romance: 'عاشقانه', action: 'اکشن', crime: 'جنایی',
  horror: 'ترسناک', thriller: 'هیجان‌انگیز', 'science-fiction': 'علمی‌تخیلی', animation: 'انیمیشن',
} as const;

export const catalogGenres = Object.entries(catalogGenreSlugs);
