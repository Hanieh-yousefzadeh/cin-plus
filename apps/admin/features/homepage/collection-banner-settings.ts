export const collectionBannerSettings = {
  marvel: { title: 'مارول', width: 1152, height: 896, ratioWidth: 9, ratioHeight: 7, placement: 'overlay' },
  bridgerton: { title: 'بریجرتون', width: 2566, height: 790, ratioWidth: 1283, ratioHeight: 395, placement: 'full-width' },
} as const;

// Public homepage desktop reference at a 1440px viewport.
export const collectionBannerDisplay = {
  viewportWidth: 1440,
  width: 1280,
  marvel: { galaxyHeight: 313.6, characterWidth: 576, characterHeight: 448 },
} as const;

export type CollectionBannerSlug = keyof typeof collectionBannerSettings;
type BannerSettings = (typeof collectionBannerSettings)[CollectionBannerSlug];

export const bannerFileLimit = 5_000_000;
export const bannerFormats = { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP' } as const;
export const bannerAccept = Object.keys(bannerFormats).join(',');

export function getBannerFormat(type: string) {
  return Object.hasOwn(bannerFormats, type) ? bannerFormats[type as keyof typeof bannerFormats] : null;
}

export function validateBannerFile(file: Pick<File, 'type' | 'size'>) {
  if (!getBannerFormat(file.type)) return 'format';
  if (file.size === 0) return 'empty';
  if (file.size > bannerFileLimit) return 'size';
  return null;
}

export function compareBannerDimensions(settings: BannerSettings, width: number, height: number) {
  return {
    sizeDiffers: width !== settings.width || height !== settings.height,
    ratioDiffers: width * settings.ratioHeight !== height * settings.ratioWidth,
    belowRecommended: width < settings.width || height < settings.height,
  };
}
