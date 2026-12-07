import { jsonBody, jsonResponse } from '../catalog/openapi.js';
import { requestDescriptionLimit, requestTitleLimit } from './input.js';

const error = { $ref: '#/components/responses/AuthError' };
const errors = { '400': error, '401': error, '500': error, '503': error };
const bodyErrors = { '413': error, '415': error };
const id = { type: 'string', format: 'uuid' };
const kind = { type: 'string', enum: ['movie', 'series'] };
const year = { type: 'integer', minimum: 1, maximum: 9999, nullable: true };
const title = { type: 'string', minLength: 1, maxLength: requestTitleLimit };
const description = { type: 'string', minLength: 1, maxLength: requestDescriptionLimit, nullable: true };
const receipt = { type: 'object', additionalProperties: false, required: ['id'], properties: { id } };

export const contentRequestPaths = {
  '/me/content-requests': { post: {
    summary: 'ثبت درخواست فیلم یا سریال',
    security: [{ userBearer: [] }],
    requestBody: jsonBody({ title, kind, year, description }, ['title', 'kind']),
    responses: { ...errors, ...bodyErrors, '409': error,
      '201': jsonResponse('رسید ثبت تازه', receipt),
      '200': jsonResponse('رسید ثبت قبلی همین کاربر در گروه در انتظار', receipt),
    },
  } },
};
