import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApiDocument } from '../dist/openapi.js';
import { subscriptionOrderInput } from '../dist/subscription-orders/input.js';

const id = 'ea84ced2-0b6c-482f-8899-8b2b842eecde';
const key = 'f4b78b95-664e-43b9-bac3-9d5133257f29';

test('subscription order input normalizes UUIDs and rejects unknown fields or ambiguous request keys', () => {
  assert.deepEqual(subscriptionOrderInput({ planId: id.toUpperCase() }, key.toUpperCase()), { planId: id, key });
  for (const header of [undefined, '', 'invalid', key + '\n', key + ', ' + key]) {
    assert.throws(() => subscriptionOrderInput({ planId: id }, header), { status: 400 });
  }
  for (const body of [null, {}, [], { planId: 'invalid' }, { planId: id, priceToman: '1' }]) {
    assert.throws(() => subscriptionOrderInput(body, key), { status: 400 });
  }
});

test('OpenAPI describes only authenticated subscription order creation and replay', () => {
  const route = openApiDocument.paths['/me/subscription-orders'];
  assert.deepEqual(Object.keys(route), ['post']);
  const operation = route.post;
  assert.deepEqual(operation.security, [{ userBearer: [] }]);
  assert.deepEqual(operation.parameters.map(({ name, in: location, required, schema }) =>
    [name, location, required, schema.format]), [['Idempotency-Key', 'header', true, 'uuid']]);
  const request = operation.requestBody.content['application/json'].schema;
  assert.deepEqual(request.required, ['planId']);
  assert.equal(request.additionalProperties, false);
  for (const code of [200, 201]) {
    const properties = operation.responses[code].content['application/json'].schema.properties;
    assert.equal(properties.priceToman.type, 'string');
    assert.equal(properties.paymentStartDeadline.format, 'date-time');
  }
  for (const code of [400, 401, 404, 409]) assert.ok(operation.responses[code]);
});
