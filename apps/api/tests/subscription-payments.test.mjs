import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { openApiDocument } from '../dist/openapi.js';
import { paymentGatewayFromEnvironment, PaymentGatewayConfigurationError } from '../dist/subscription-payments/gateway.js';

test('mock gateway requires explicit sandbox selection and a recognized sandbox environment', async () => {
  assert.equal(paymentGatewayFromEnvironment({ NODE_ENV: 'production' }), undefined);
  assert.equal(paymentGatewayFromEnvironment({ NODE_ENV: 'development' }), undefined);
  for (const NODE_ENV of [undefined, 'production', 'staging', 'typo']) {
    assert.throws(() => paymentGatewayFromEnvironment({ NODE_ENV, SUBSCRIPTION_PAYMENT_GATEWAY: 'mock' }),
      PaymentGatewayConfigurationError);
  }
  assert.throws(() => paymentGatewayFromEnvironment({ NODE_ENV: 'test', SUBSCRIPTION_PAYMENT_GATEWAY: 'real' }),
    PaymentGatewayConfigurationError);

  for (const NODE_ENV of ['test', 'development']) {
    const sandbox = paymentGatewayFromEnvironment({ NODE_ENV, SUBSCRIPTION_PAYMENT_GATEWAY: 'mock' });
    const input = { attemptId: randomUUID(), orderId: randomUUID(), amountToman: 9223372036854775807n, signal: new AbortController().signal };
    const result = await sandbox.createSession(input);
    assert.deepEqual(result, { kind: 'created', reference: input.attemptId });
    assert.deepEqual(await sandbox.createSession(input), result);
    assert.equal(new URL(sandbox.checkoutUrl(result.reference)).hostname, 'checkout.cin-plus.test');
    await assert.rejects(sandbox.createSession({ ...input, signal: AbortSignal.abort() }), { name: 'AbortError' });
  }
});

test('production startup refuses mock configuration before opening a database or listener', () => {
  const child = spawnSync(process.execPath, ['dist/index.js'], {
    encoding: 'utf8', timeout: 5000,
    env: { ...process.env, NODE_ENV: 'production', SUBSCRIPTION_PAYMENT_GATEWAY: 'mock', DATABASE_URL: '' },
  });
  assert.equal(child.status, 1);
  assert.equal(child.stdout, '');
  assert.equal(child.stderr.trim(), 'Payment gateway configuration is unavailable in this environment.');
});

test('OpenAPI documents authenticated idempotent payment initiation with no caller-supplied financial fields', () => {
  const route = openApiDocument.paths['/me/subscription-orders/{orderId}/payment-attempts'].post;
  assert.deepEqual(route.security, [{ userBearer: [] }]);
  assert.equal(route.requestBody, undefined);
  assert.deepEqual(route.parameters.map(p => [p.name, p.in, p.required]), [
    ['orderId', 'path', true], ['Idempotency-Key', 'header', true],
  ]);
  for (const status of ['201', '200', '401', '409', '503']) assert.ok(route.responses[status]);
  const schema = route.responses['201'].content['application/json'].schema;
  assert.equal(schema.properties.checkoutUrl.nullable, true);
  assert.equal(schema.properties.gateway_ref, undefined);
});

test('verification HTTP documents a bodyless lookup rather than receipt submission', () => {
  const route = openApiDocument.paths['/me/subscription-orders/{orderId}/payment-attempts/{attemptId}/verify'].post;
  assert.deepEqual(route.security, [{ userBearer: [] }]);
  assert.deepEqual(route.parameters.map(value => value.name), ['orderId', 'attemptId']);
  assert.equal(route.requestBody, undefined);
  const schema = route.responses['200'].content['application/json'].schema;
  assert.deepEqual(schema.required, ['attemptId', 'status']);
  assert.ok(schema.properties.status.enum.includes('unverified'));
});

test('the dedicated payment worker also rejects mock configuration in production', () => {
  const child = spawnSync(process.execPath, ['dist/payment-worker.js'], {
    encoding: 'utf8', timeout: 5000,
    env: { ...process.env, NODE_ENV: 'production', SUBSCRIPTION_PAYMENT_GATEWAY: 'mock', DATABASE_URL: '' },
  });
  assert.equal(child.status, 1);
  assert.equal(child.stdout, '');
  assert.equal(child.stderr.trim(), 'CIN+ payment worker could not start or stopped unexpectedly.');
});
