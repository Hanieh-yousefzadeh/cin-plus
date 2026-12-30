import { adminSecurity, errors, jsonBody, jsonResponse, pathId } from '../catalog/openapi.ts';
import { planBadgeLimit, planFeatureCount, planFeatureLimit, planIconBase64Limit, planIcons, planNameLimit, planTerms,
  requiredPlanFields } from './input.ts';

const money = { type: 'string', pattern: '^[0-9]*[1-9][0-9]*(?![\\s\\S])', example: '150000' };
const publicProperties = {
  name: { type: 'string', minLength: 1, maxLength: planNameLimit, description: 'نام طرح پس از حذف فاصله‌های ابتدا و انتها.' },
  term: { type: 'string', enum: planTerms, description: 'مدت تقویمی طرح، یک ماه، سه ماه یا یک سال.' },
  priceToman: {
    ...money,
    description: 'قیمت صحیح به تومان، به‌صورت رشتهٔ رقم‌های ده‌دهی، از ۱ تا 9223372036854775807.',
  },
  discountPriceToman: { ...money, description: 'قیمت نهایی به تومان، کمتر از قیمت اصلی.' },
  features: { type: 'array', maxItems: planFeatureCount, items: { type: 'string', maxLength: planFeatureLimit } },
  badge: { type: 'string', maxLength: planBadgeLimit },
  icon: { type: 'string', enum: planIcons, description: 'آیکون پلن. در صورت نبود مقدار، آیکون پیش‌فرض مدت نمایش داده می‌شود.' },
  iconSvg: { type: 'string', format: 'byte', maxLength: planIconBase64Limit,
    description: 'فایل SVG اعتبارسنجی‌شده تا ۱۶ کیبی‌بایت با کدگذاری Base64. هنگام ویرایش، نبود فیلد فایل فعلی را نگه می‌دارد.' },
};
const responseProperties = { ...publicProperties, isActive: { type: 'boolean' } };
const inputProperties = {
  ...responseProperties,
  discountPriceToman: { ...publicProperties.discountPriceToman, nullable: true },
  badge: { ...publicProperties.badge, nullable: true },
  icon: { ...publicProperties.icon, enum: [...planIcons, null], nullable: true },
};
const plan = {
  type: 'object', required: ['id', ...requiredPlanFields], properties: {
    id: { type: 'string', format: 'uuid' }, ...responseProperties,
  },
};
const { '400': badRequest, '401': unauthorized, '404': notFound, '409': conflict,
  '413': tooLarge, '415': unsupported, '500': internal, '503': unavailable } = errors;
const readErrors = { '400': badRequest, '401': unauthorized, '500': internal, '503': unavailable };
const writeErrors = { ...readErrors, '413': tooLarge, '415': unsupported };

export const subscriptionPlanPaths = {
  '/subscription-plans': { get: {
    summary: 'فهرست عمومی پلن‌های فعال اشتراک', security: [],
    responses: { ...readErrors, '200': jsonResponse('پلن‌هایی که اکنون قابل انتخاب هستند.', { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['id', 'name', 'term', 'priceToman'],
      properties: { id: plan.properties.id, ...publicProperties },
    } }) },
  } },
  '/admin/subscription-plans': {
    get: {
      summary: 'فهرست طرح‌های فعال و غیرفعال به‌ترتیب مدت، نام و شناسه', security: adminSecurity,
      responses: { '200': jsonResponse('فهرست طرح‌ها', { type: 'array', items: plan }), ...readErrors },
    },
    post: {
      summary: 'ایجاد طرح اشتراک', security: adminSecurity,
      requestBody: jsonBody(inputProperties, [...requiredPlanFields]),
      responses: { '201': jsonResponse('طرح ایجاد شد', plan), ...writeErrors },
    },
  },
  '/admin/subscription-plans/{id}': {
    patch: {
      summary: 'ویرایش یا تغییر وضعیت طرح اشتراک', security: adminSecurity, parameters: [pathId()],
      requestBody: jsonBody(inputProperties),
      responses: { '200': jsonResponse('طرح به‌روزرسانی شد', plan), ...writeErrors, '404': notFound },
    },
    delete: {
      summary: 'حذف دائمی پلن اشتراک بدون سفارش', security: adminSecurity, parameters: [pathId()],
      responses: { '204': { description: 'پلن حذف شد' }, ...readErrors, '404': notFound, '409': conflict },
    },
  },
};
