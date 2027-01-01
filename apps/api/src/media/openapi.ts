import { adminSecurity, errors, jsonBody, jsonResponse, pathId } from '../catalog/openapi.ts';

const text = { type: 'string' };
const identifier = { type: 'string', format: 'uuid' };
const byteCount = { type: 'string', pattern: '^[0-9]+$' };
const success = { description: 'عملیات انجام شد.' };
const explicitConfirmation = { name: 'confirm', in: 'query', required: true, schema: { type: 'string', enum: ['true'] } };
import { uploadEditions as editionKinds, videoResolutions } from './capabilities.ts';
const object = (properties: Record<string, object>) => ({ type: 'object', properties });
const array = (items: object) => ({ type: 'array', items });
const jobs = object({ jobIds: array(identifier) });
const item = pathId('item');
const upload = pathId('upload');
const job = pathId('job');

function operation(summary: string, status: number, schema?: object, parameters: object[] = []) {
  return {
    summary, security: adminSecurity, ...(parameters.length ? { parameters } : {}),
    responses: { ...errors, [status]: schema ? jsonResponse(success.description, schema) : success },
  };
}

const uploadRoot = '/admin/media/items/{item}/uploads';
const uploadPath = uploadRoot + '/{upload}';
const jobRoot = '/admin/media/items/{item}/jobs/{job}';
const qualityRoot = '/admin/media/items/{item}/editions/{edition}/qualities/{resolution}';
const resolution = { name: 'resolution', in: 'path', required: true, schema: { type: 'integer', enum: videoResolutions } };
const uploadFields = { id: identifier, partBytes: { type: 'integer' }, expiresAt: { type: 'string', format: 'date-time' } };

export const mediaPaths = {
  '/admin/media/items/{item}/confirm-recovery': {
    post: operation('تأیید بازیابی پخش پس از ترمیم HLS، مستقل از انتشار کاتالوگ', 204, undefined, [item, explicitConfirmation]),
  },
  [uploadRoot]: { post: {
    ...operation('ایجاد نشست بارگذاری رسانه', 201, object(uploadFields), [item]),
    requestBody: jsonBody({ sizeBytes: byteCount, edition: { type: 'string', enum: editionKinds },
      subtitleSourceId: identifier,
      resolutions: { type: 'array', minItems: 1, maxItems: videoResolutions.length, uniqueItems: true,
        items: resolution.schema, description: 'کیفیت‌های ویدیو تا ارتفاع منبع. با حذف فیلد، تمام کیفیت‌های مجاز تولید می‌شوند. برای زیرنویس پذیرفته نمی‌شود.' },
    }, ['sizeBytes', 'edition']),
  } },
  [uploadPath]: { get: operation('ادامهٔ بارگذاری و پیشرفت قطعه‌های تأییدشده', 200, object({
    ...uploadFields, status: text, sizeBytes: byteCount, receivedBytes: byteCount,
    acceptedParts: array({ type: 'integer' }), sourceId: { ...identifier, nullable: true },
  }), [item, upload]) },
  [uploadPath + '/parts/{part}']: { put: {
    ...operation('ارسال قطعهٔ باینری با Content-Length مطابق اندازهٔ همان قطعه', 204, undefined,
      [item, upload, { name: 'part', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }]),
    requestBody: { required: true, content: {
      'application/octet-stream': { schema: { type: 'string', format: 'binary' } },
    } },
  } },
  [uploadPath + '/complete']: { post: operation('نهایی‌سازی تکرارپذیر و ثبت منبع', 200,
    object({ sourceId: identifier, ...jobs.properties }), [item, upload]) },
  [jobRoot + '/cancel']: { post: operation('لغو پردازش رسانه', 204, undefined, [item, job]) },
  [jobRoot + '/retry']: { post: operation('تکرار پردازش در انتهای صف', 202, object({ id: identifier }), [item, job]) },
  '/admin/media/items/{item}/editions': { get: operation('نسخه‌ها، کیفیت‌های بستهٔ فعال و شناسه‌های قابل لغو یا تکرار', 200, array(object({
    id: identifier, kind: text, sourceId: { ...identifier, nullable: true }, durationMs: { ...byteCount, nullable: true },
    cancelJobIds: array(identifier), retryJobIds: array(identifier),
    qualities: array(object({ resolution: resolution.schema, enabled: { type: 'boolean' }, hlsStatus: text, downloadStatus: text })),
  })), [item]) },
  ...Object.fromEntries(([
    ['enable', 'فعال‌کردن کیفیت'], ['disable', 'غیرفعال‌کردن کیفیت'], ['delete', 'حذف تأییدشدهٔ کیفیت'],
    ['regenerate', 'بازتولید کیفیت'],
  ] as const).map(([action, label]) => [qualityRoot + '/' + action, {
    post: operation(label, action === 'regenerate' ? 202 : 204, action === 'regenerate' ? jobs : undefined,
      [item, pathId('edition'), resolution, ...(action === 'delete' ? [explicitConfirmation] : [])]),
  }])),
  '/admin/media/storage': { get: operation('مصرف کل فضای رسانه', 200, object({ bytes: byteCount })) },
  '/admin/media/items/{item}/storage': { get: operation('مصرف فضای رسانهٔ فیلم یا قسمت', 200, object({ bytes: byteCount }), [item]) },
  '/admin/notifications': {
    get: operation('اعلان‌های عمومی مدیر', 200, array(object({
      id: identifier, job_id: { ...identifier, nullable: true }, kind: { type: 'string', enum: ['processing_succeeded', 'processing_failed'] },
      created_at: { type: 'string', format: 'date-time' }, read_at: { type: 'string', format: 'date-time', nullable: true },
      job: { ...object({ release: object({ playable_id: identifier }) }), nullable: true },
    }))),
    delete: operation('حذف همهٔ اعلان‌ها با تأیید', 204, undefined, [explicitConfirmation]),
  },
  '/admin/notifications/{id}/read': { post: operation('ثبت خواندن اعلان', 204, undefined, [pathId()]) },
  '/admin/notifications/{id}': { delete: operation('حذف اعلان', 204, undefined, [pathId()]) },
};
