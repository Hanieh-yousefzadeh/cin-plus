import { adminSecurity, errors, jsonBody, jsonResponse } from '../catalog/openapi.ts';
import { videoResolutions } from '../media/capabilities.ts';

const playbackKinds = ['movies', 'series'];
const quality = { type: 'integer', enum: videoResolutions };
const optionalQuality = { type: 'integer', nullable: true, enum: [...videoResolutions, null] };

export const playbackSettingsPaths = {
  '/playback-settings': { get: {
    summary: 'کیفیت پیش‌فرض پخش فیلم و سریال',
    security: [],
    responses: { ...errors, '200': jsonResponse('کیفیت ذخیره‌شده برای هر نوع محتوا', {
      type: 'object', additionalProperties: false, required: playbackKinds,
      properties: { movies: optionalQuality, series: optionalQuality },
    }) },
  } },
  '/admin/playback-settings': { put: {
    summary: 'ذخیرهٔ کیفیت پیش‌فرض پخش برای یک نوع محتوا',
    security: adminSecurity,
    requestBody: jsonBody({ kind: { type: 'string', enum: playbackKinds }, quality }, ['kind', 'quality']),
    responses: { ...errors, '204': { description: 'کیفیت پیش‌فرض ذخیره شد.' } },
  } },
};
