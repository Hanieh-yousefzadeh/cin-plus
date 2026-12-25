export const videoEditions: readonly string[] = ['persian_dubbed', 'original', 'original_fa_burned'];
export const uploadEditions = [...videoEditions, 'subtitle'];
export const videoResolutions: readonly number[] = [480, 720, 1080];

export function isVideoResolution(value: unknown): value is string {
  return typeof value === 'string' && videoResolutions.some(resolution => String(resolution) === value);
}
