import { adminSecurity, errors, jsonBody, jsonResponse } from '../catalog/openapi.ts';
import { pageBodyLimit, socialLinkLimit, type PageKey } from './input.ts';

const body = { type: 'string', maxLength: pageBodyLimit, description: 'متن ساده؛ رشتهٔ خالی متن را پاک می‌کند.' };
const socialLinks = {
  type: 'array', maxItems: socialLinkLimit, items: {
    type: 'object', additionalProperties: false, required: ['label', 'url'],
    properties: {
      label: { type: 'string', minLength: 1, maxLength: 100 },
      url: { type: 'string', format: 'uri', pattern: '^[Hh][Tt][Tt][Pp][Ss]?://', maxLength: 2048 },
    },
  },
};
const contact = {
  phone: { type: 'string', nullable: true, maxLength: 64 },
  email: { type: 'string', nullable: true, maxLength: 254 },
  address: { type: 'string', nullable: true, maxLength: 1000 },
  socialLinks,
};

function pageOperations(key: PageKey, title: string) {
  const changes = key === 'contact' ? { body, ...contact } : { body };
  const properties = { key: { type: 'string', enum: [key] }, ...changes };
  return {
    ['/pages/' + key]: { get: {
      summary: 'خواندن عمومی ' + title, security: [],
      responses: { ...errors, '200': jsonResponse(title, {
        type: 'object', additionalProperties: false, required: Object.keys(properties), properties,
      }) },
    } },
    ['/admin/pages/' + key]: { patch: {
      summary: 'ویرایش ' + title, security: adminSecurity,
      description: key === 'contact'
        ? 'فیلدهای ارسال‌نشده حفظ می‌شوند. null یا رشتهٔ خالی اطلاعات تماس را پاک می‌کند و آرایهٔ خالی پیوندها را پاک می‌کند.'
        : 'متن صفحه به‌صورت متن ساده ذخیره می‌شود.',
      requestBody: jsonBody(changes),
      responses: { ...errors, '204': { description: 'ویرایش ثبت شد.' } },
    } },
  };
}

export const staticPagePaths = {
  ...pageOperations('about', 'دربارهٔ ما'),
  ...pageOperations('contact', 'تماس با ما'),
};
