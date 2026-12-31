import { imageLimit, imageTypes, trailerLimit } from './assets.ts';

const error = { $ref: '#/components/responses/AuthError' } as const;
const errors = { '400': error, '401': error, '404': error, '500': error, '503': error };
const binary = { schema: { type: 'string', format: 'binary' } } as const;
const imageContent = Object.fromEntries(Object.values(imageTypes).map(type => [type, binary]));
const trailerContent = { 'video/mp4': binary };
const id = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } } as const;

function upload(summary: string, profile?: boolean, trailer?: boolean) {
  return {
    summary, security: profile ? [{ userBearer: [] }] : [{ adminBearer: [] }],
    parameters: [...(profile ? [] : [id]), {
      name: 'Content-Length', in: 'header', required: true,
      schema: { type: 'integer', minimum: 1, ...(!trailer && { maximum: imageLimit }) },
      ...(trailer && { description: 'سقف پیکربندی سرور؛ پیش‌فرض ' + trailerLimit + ' بایت.' }),
    }],
    requestBody: { required: true, content: trailer ? trailerContent : imageContent },
    responses: { ...errors, '204': { description: 'فایل معتبر ذخیره و مرجع آن ثبت شد.' },
      '409': error, '413': error, '415': error },
  };
}

function read(summary: string, profile?: boolean, trailer?: boolean) {
  return {
    summary, security: profile ? [{ userBearer: [] }] : [],
    parameters: [...(profile ? [] : [id]), ...(trailer ? [
      { name: 'Range', in: 'header', schema: { type: 'string' } },
      { name: 'If-Range', in: 'header', description: 'با ارسال این هدر، فایل کامل تحویل می‌شود.', schema: { type: 'string' } },
    ] : [])],
    responses: { ...errors, '200': { description: 'فایل جاری.', content: trailer ? trailerContent : imageContent },
      ...(trailer && {
        '206': { description: 'بازهٔ درخواستی فایل.', content: trailerContent,
          headers: { 'Content-Range': { schema: { type: 'string' } } } },
        '416': { description: 'بازهٔ نامعتبر یا غیرقابل ارائه.',
          headers: { 'Content-Range': { schema: { type: 'string' } } } },
      }),
    },
  };
}

export const assetPaths = {
  '/me/profile/image': {
    get: { ...read('دریافت تصویر خصوصی پروفایل', true),
      description: 'پاسخ ۴۰۴ هنگام نبود تصویر اختصاصی، علامت نمایش تصویر پیش‌فرض است.' },
    put: upload('جایگزینی تصویر خصوصی پروفایل', true),
    delete: { summary: 'بازگرداندن تصویر پروفایل به حالت پیش‌فرض', security: [{ userBearer: [] }],
      responses: { ...errors, '204': { description: 'مرجع تصویر اختصاصی پاک شد.' } } },
  },
  '/admin/catalog/items/{id}/image': {
    get: { ...read('دریافت تصویر فیلم یا سریال در پنل'), security: [{ adminBearer: [] }] },
    put: upload('بارگذاری تصویر کاتالوگ'),
  },
  '/admin/catalog/items/{id}/backdrop': { put: upload('بارگذاری تصویر پس‌زمینهٔ فیلم یا سریال') },
  '/admin/catalog/collections/{id}/banner': { put: upload('بارگذاری تصویر بنر مجموعه') },
  '/admin/catalog/people/{id}/image': { put: upload('بارگذاری تصویر بازیگر یا کارگردان') },
  '/admin/catalog/seasons/{id}/image': { put: upload('بارگذاری تصویر فصل') },
  '/admin/catalog/items/{id}/trailer-file': { put: upload('بارگذاری تریلر فیلم یا سریال', false, true) },
  '/catalog/items/{id}/image': { get: read('دریافت تصویر محتوای قابل نمایش') },
  '/catalog/items/{id}/backdrop': { get: read('دریافت تصویر پس‌زمینهٔ فیلم یا سریال منتشرشده') },
  '/catalog/collections/{id}/banner': { get: read('دریافت بنر مجموعهٔ منتشرشده') },
  '/catalog/people/{id}/image': { get: read('دریافت تصویر بازیگر یا کارگردان') },
  '/catalog/seasons/{id}/image': { get: read('دریافت تصویر فصل منتشرشده') },
  '/catalog/items/{id}/trailer': { get: read('دریافت تریلر فیلم یا سریال منتشرشده', false, true) },
} as const;
