import { adminSecurity, errors, jsonBody, jsonResponse, pathId } from '../catalog/openapi.ts';
import { planFields, planNameLimit, planTerms } from './input.ts';

const properties = {
  name: { type: 'string', minLength: 1, maxLength: planNameLimit, description: 'نام طرح پس از حذف فاصله‌های ابتدا و انتها.' },
  term: { type: 'string', enum: planTerms, description: 'مدت تقویمی طرح، یک ماه، سه ماه یا یک سال.' },
  priceToman: {
    type: 'string', pattern: '^[0-9]*[1-9][0-9]*(?![\\s\\S])', example: '150000',
    description: 'قیمت صحیح به تومان، به‌صورت رشتهٔ رقم‌های ده‌دهی، از ۱ تا 9223372036854775807.',
  },
  isActive: { type: 'boolean' },
};
const plan = {
  type: 'object', required: ['id', ...planFields], properties: {
    id: { type: 'string', format: 'uuid' }, ...properties,
  },
};
const { '400': badRequest, '401': unauthorized, '404': notFound, '413': tooLarge, '415': unsupported, '500': internal, '503': unavailable } = errors;
const readErrors = { '400': badRequest, '401': unauthorized, '500': internal, '503': unavailable };
const writeErrors = { ...readErrors, '413': tooLarge, '415': unsupported };

export const subscriptionPlanPaths = {
  '/subscription-plans': { get: {
    summary: 'فهرست عمومی پلن‌های فعال اشتراک', security: [],
    responses: { ...readErrors, '200': jsonResponse('پلن‌هایی که اکنون قابل انتخاب هستند.', { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['id', 'name', 'term', 'priceToman'],
      properties: { id: plan.properties.id, name: properties.name, term: properties.term, priceToman: properties.priceToman },
    } }) },
  } },
  '/admin/subscription-plans': {
    get: {
      summary: 'فهرست طرح‌های فعال و غیرفعال به‌ترتیب نام و شناسه', security: adminSecurity,
      responses: { '200': jsonResponse('فهرست طرح‌ها', { type: 'array', items: plan }), ...readErrors },
    },
    post: {
      summary: 'ایجاد طرح اشتراک', security: adminSecurity,
      requestBody: jsonBody(properties, [...planFields]),
      responses: { '201': jsonResponse('طرح ایجاد شد', plan), ...writeErrors },
    },
  },
  '/admin/subscription-plans/{id}': {
    patch: {
      summary: 'ویرایش یا تغییر وضعیت طرح اشتراک', security: adminSecurity, parameters: [pathId()],
      requestBody: jsonBody(properties),
      responses: { '200': jsonResponse('طرح به‌روزرسانی شد', plan), ...writeErrors, '404': notFound },
    },
  },
};
