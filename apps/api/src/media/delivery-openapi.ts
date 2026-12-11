import { errors, jsonResponse, pathId } from '../catalog/openapi.ts';

const base = '/media/{itemId}/editions/{editionId}/releases/{releaseId}';
const deliveryErrors = { '400': errors['400'], '401': errors['401'], '403': errors['401'],
  '404': errors['404'], '500': errors['500'], '503': errors['503'] };
const security = [{}, { userBearer: [] }];
const identifiers = [pathId('itemId'), pathId('editionId'), pathId('releaseId')];
const string = { type: 'string' };
const quality = { type: 'integer', enum: [480, 720, 1080] };
const rendition = [...identifiers, { in: 'path', name: 'quality', required: true, schema: quality },
  { in: 'path', name: 'revision', required: true, schema: { ...string, pattern: '^[A-Za-z0-9_-]{43}$' } }];
const cache = { 'Cache-Control': { schema: { ...string, enum: ['private, no-store'] } } };
const ranged = { ...cache, ETag: { schema: string }, 'Accept-Ranges': { schema: { ...string, enum: ['bytes'] } } };
const length = { 'Content-Length': { schema: { type: 'integer' } } };
const contentRange = { 'Content-Range': { schema: string } };
const binary = (type: string, description: string, headers = cache) => ({
  description, headers, content: { [type]: { schema: { ...string, format: 'binary' } } },
});
const m3u8 = 'application/vnd.apple.mpegurl';
const propertyObject = (properties: object) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const access = 'مهمان فقط برای محتوای رایگان مجاز است. برای محتوای اشتراکی، در هر درخواست Authorization: Bearer و اشتراک فعال لازم‌اند.';

export const mediaDeliveryPaths = {
  '/media/{itemId}': { get: {
    summary: 'گزینه‌های قابل تحویل پخش و دانلود', description: access, security, parameters: [pathId('itemId')],
    responses: { ...deliveryErrors, '200': jsonResponse('نشانی‌های نسبی API برای خروجی‌های مجاز.', propertyObject({
      editions: { type: 'array', items: propertyObject({ edition: string, masterUrl: { ...string, nullable: true },
        downloads: { type: 'array', items: propertyObject({ quality, sizeBytes: string, durationMs: string, url: string }) } }) },
    })) },
  } },
  [base + '/hls/master.m3u8']: { get: {
    summary: 'فهرست اصلی HLS', description: access, security, parameters: identifiers,
    responses: { ...deliveryErrors, '200': binary(m3u8, 'فهرست کیفیت‌های مجاز.') },
  } },
  [base + '/hls/{quality}/{revision}/stream.m3u8']: { get: {
    summary: 'فهرست پخش یک کیفیت HLS', description: access, security, parameters: rendition,
    responses: { ...deliveryErrors, '200': binary(m3u8, 'فهرست قطعه‌های همان نسخه.') },
  } },
  [base + '/hls/{quality}/{revision}/segments/{segment}']: { get: {
    summary: 'قطعهٔ HLS با بررسی مستقل مجوز',
    description: access + ' اگر مجوز حین انتقال از دست برود، پاسخ باز قطع می‌شود.', security,
    parameters: [...rendition, { in: 'path', name: 'segment', required: true, schema: { ...string, pattern: '^[0-9]{1,12}\\.ts$' } }],
    responses: { ...deliveryErrors, '200': binary('video/mp2t', 'قطعهٔ مجاز.', { ...cache, ...length }) },
  } },
  [base + '/downloads/{quality}/{revision}/video.mp4']: { get: {
    summary: 'دانلود MP4 با پشتیبانی از یک بازهٔ بایت',
    description: access + ' اگر مجوز حین انتقال از دست برود، ادامهٔ دریافت قطع می‌شود.', security,
    parameters: [...rendition,
      { in: 'header', name: 'Range', schema: string, description: 'یک بازهٔ بسته، باز یا پسوندی با واحد bytes. برای چند بازهٔ معتبر، فایل کامل با وضعیت ۲۰۰ ارسال می‌شود.' },
      { in: 'header', name: 'If-Range', schema: string, description: 'فقط ETag قوی همان نسخه بازه را حفظ می‌کند. در صورت عدم تطابق، فایل کامل ارسال می‌شود.' }],
    responses: { ...deliveryErrors,
      '200': binary('video/mp4', 'فایل کامل.', { ...ranged, ...length }),
      '206': binary('video/mp4', 'بازهٔ معتبر از همان نسخه.', { ...ranged, ...length, ...contentRange }),
      '416': { description: 'بازه نامعتبر یا غیرقابل ارائه است.', headers: { ...ranged, ...contentRange } },
    },
  } },
};
