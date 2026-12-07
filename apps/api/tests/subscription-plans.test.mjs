import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApiDocument } from '../dist/openapi.js';
import { createPlanInput, updatePlanInput } from '../dist/subscription-plans/input.js';

const valid = { name: ' طرح پایه ', term: 'one_month', priceToman: '00001', isActive: false };
const max = '9223372036854775807';
const invalid = { status: 400 };

test('subscription plan inputs preserve exact prices and explicit status', () => {
  assert.deepEqual(createPlanInput(valid), {
    name: 'طرح پایه', term: 'one_month', price_toman: 1n, is_active: false,
  });
  assert.deepEqual(updatePlanInput({ priceToman: max }), { price_toman: BigInt(max) });
  assert.deepEqual(updatePlanInput({ isActive: true }), { is_active: true });
  for (const priceToman of ['', '0', '000', '-1', '1.0', '+1', '1e2', '1\n', ' 1', '۱', '9223372036854775808', '9'.repeat(200), 100, null]) {
    assert.throws(() => createPlanInput({ ...valid, priceToman }), invalid);
    assert.throws(() => updatePlanInput({ priceToman }), invalid);
  }
});

test('subscription plan inputs reject unknown fields, invalid values and missing creation fields', () => {
  for (const key of Object.keys(valid)) {
    const { [key]: _removed, ...partial } = valid;
    assert.throws(() => createPlanInput(partial), invalid);
  }
  for (const input of [null, [], {}, { extra: true }, { name: '' }, { name: '  ' },
    { name: 'a'.repeat(251) }, { name: 'a\nb' }, { term: '30_days' }, { isActive: 'false' }]) {
    assert.throws(() => updatePlanInput(input), invalid);
  }
  assert.throws(() => createPlanInput({ ...valid, extra: true }), invalid);
});

test('OpenAPI documents admin-only subscription plans and bigint strings', () => {
  const { get, post } = openApiDocument.paths['/admin/subscription-plans'];
  const { patch } = openApiDocument.paths['/admin/subscription-plans/{id}'];
  for (const operation of [get, post, patch]) {
    assert.deepEqual(operation.security, [{ adminBearer: [] }]);
    assert.ok(operation.responses['401']);
  }
  const createBody = post.requestBody.content['application/json'].schema;
  const patchBody = patch.requestBody.content['application/json'].schema;
  assert.deepEqual(createBody.required, ['name', 'term', 'priceToman', 'isActive']);
  assert.deepEqual(createBody.properties.term.enum, ['one_month', 'three_months', 'one_year']);
  assert.equal(createBody.properties.priceToman.type, 'string');
  const pattern = new RegExp(createBody.properties.priceToman.pattern);
  assert.ok(pattern.test(max));
  assert.ok(!pattern.test('00'));
  assert.ok(!pattern.test('1\n'));
  assert.equal(patchBody.minProperties, 1);
  assert.equal(patchBody.additionalProperties, false);
  assert.equal(patch.parameters[0].schema.format, 'uuid');
  assert.ok(patch.responses['404']);
  assert.equal(post.responses['201'].content['application/json'].schema.properties.priceToman.type, 'string');
});
