import { adminSecurity, errors, jsonBody, jsonResponse } from '../catalog/openapi.ts';
import { aboutSlots, svgLimit } from './about-assets.ts';
import { pageBodyLimit, socialLinkLimit, type PageKey } from './input.ts';
import { contactSlots } from './service.ts';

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

const slot = { type: 'string', enum: aboutSlots };
const heading = { type: 'string', maxLength: 120 };
const aboutContent = {
  type: 'object', additionalProperties: false, required: ['order', 'introduction', 'features'],
  properties: {
    order: { type: 'array', minItems: 3, maxItems: 3, uniqueItems: true, items: slot },
    introduction: { type: 'object', additionalProperties: false, required: ['heading', 'body'], properties: { heading, body } },
    features: { type: 'object', additionalProperties: false, required: ['heading', 'items'], properties: {
      heading, items: { type: 'array', maxItems: 3, items: {
        type: 'object', additionalProperties: false, required: ['icon', 'title', 'description'],
        properties: { icon: { type: 'string', enum: ['devices', 'speed', 'quality'] }, title: heading,
          description: { type: 'string', maxLength: 240 } },
      } },
    } },
  },
};
const assetPath = { in: 'path', name: 'slot', required: true, schema: slot };
const contactSlot = { type: 'string', enum: contactSlots };
const contactAssetPath = { ...assetPath, schema: contactSlot };
const svgContent = { 'image/svg+xml': { schema: { type: 'string', format: 'binary' } } };
const aboutSchema = {
  type: 'object', additionalProperties: false, required: ['key', 'body'],
  properties: { key: { type: 'string', enum: ['about'] }, body, content: aboutContent,
    assets: { type: 'array', items: slot } },
};
const aboutResponse = jsonResponse('دربارهٔ ما', aboutSchema);
const adminAboutResponse = jsonResponse('تنظیمات دربارهٔ ما', {
  ...aboutSchema,
  required: [...aboutSchema.required, 'lastEditedAt'],
  properties: { ...aboutSchema.properties, lastEditedAt: { type: 'string', format: 'date-time', nullable: true } },
});

function pageOperations(key: PageKey, title: string) {
  const changes = key === 'contact' ? { body, ...contact } : { body, content: aboutContent };
  const properties = { key: { type: 'string', enum: [key] }, ...changes };
  return {
    ['/pages/' + key]: { get: {
      summary: 'خواندن عمومی ' + title, security: [],
      responses: { ...errors, '200': key === 'about' ? aboutResponse : jsonResponse(title, {
        type: 'object', additionalProperties: false, required: Object.keys(properties),
        properties: { ...properties, assets: { type: 'array', items: contactSlot } },
      }) },
    } },
    ['/admin/pages/' + key]: {
      ...(key === 'about' ? { get: { summary: 'خواندن تنظیمات دربارهٔ ما', security: adminSecurity,
        responses: { ...errors, '200': adminAboutResponse } } } : { get: {
        summary: 'خواندن تنظیمات تماس با ما', security: adminSecurity,
        responses: { ...errors, '200': jsonResponse(title, {
          type: 'object', required: [...Object.keys(properties), 'lastEditedAt'],
          properties: { ...properties, assets: { type: 'array', items: contactSlot },
            lastEditedAt: { type: 'string', format: 'date-time', nullable: true } },
        }) },
      } }),
      patch: {
      summary: 'ویرایش ' + title, security: adminSecurity,
      description: key === 'contact'
        ? 'فیلدهای ارسال‌نشده حفظ می‌شوند. null یا رشتهٔ خالی اطلاعات تماس را پاک می‌کند و آرایهٔ خالی پیوندها را پاک می‌کند.'
        : 'متن و ترتیب بخش‌ها ذخیره می‌شود. فیلدهای ارسال‌نشده حفظ می‌شوند.',
      requestBody: jsonBody(changes),
      responses: { ...errors, '204': { description: 'ویرایش ثبت شد.' } },
    } },
  };
}

export const staticPagePaths = {
  ...pageOperations('about', 'دربارهٔ ما'),
  ...pageOperations('contact', 'تماس با ما'),
  '/pages/contact/assets/{slot}': { get: {
    summary: 'تصویر صفحهٔ تماس با ما', security: [], parameters: [contactAssetPath],
    responses: { ...errors, '200': { description: 'تصویر SVG', content: svgContent } },
  } },
  '/admin/pages/contact/assets/{slot}': { put: {
    summary: 'جایگزینی تصویر صفحهٔ تماس با ما', security: adminSecurity, parameters: [contactAssetPath],
    description: 'Maximum ' + svgLimit + ' bytes. Embedded raster artwork and local references only.',
    requestBody: { required: true, content: svgContent },
    responses: { ...errors, '204': { description: 'تصویر ذخیره شد.' } },
  } },
  '/pages/about/assets/{slot}': { get: { summary: 'تصویر صفحهٔ دربارهٔ ما', security: [], parameters: [assetPath],
    responses: { ...errors, '200': { description: 'تصویر SVG', content: { 'image/svg+xml': {
      schema: { type: 'string', format: 'binary' },
    } } } },
  } },
  '/admin/pages/about/assets/{slot}': { put: { summary: 'جایگزینی تصویر صفحهٔ دربارهٔ ما', security: adminSecurity,
    parameters: [assetPath], requestBody: { required: true, content: { 'image/svg+xml': { schema: {
      type: 'string', format: 'binary', description: 'Maximum ' + svgLimit + ' bytes. Embedded raster artwork and local references only.',
    } } } }, responses: { ...errors, '204': { description: 'تصویر ذخیره شد.' } },
  } },
};
