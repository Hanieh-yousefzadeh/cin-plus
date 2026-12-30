import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { actionInput, orderQuery } from '../src/finance/input.ts';
import { listOrders } from '../src/finance/queries.ts';
import { openApiDocument } from '../src/openapi.ts';

test('financial inputs bound pages, convert exact dates and allow decisions without a reason or ticket', () => {
  const id = randomUUID();
  const order = orderQuery({ orderId: id.toUpperCase(), limit: '100', from: '2026-12-07T10:00:00Z' });
  assert.equal(order.page.take, 101);
  assert.equal(order.orderId, id);
  assert.equal(order.from.toISOString(), '2026-12-07T10:00:00.000Z');
  assert.deepEqual(actionInput({ receiptId: id, reason: '  بررسی  ' }, 'receiptId'), {
    target: { receiptId: id }, reason: 'بررسی', ticketId: undefined,
  });
  for (const query of [{ limit: '101' }, { refundStatus: 'pending' }, { from: '2026-02-30T00:00:00Z' },
    { to: '2026-01-01T00:00:00Z', from: '2026-01-02T00:00:00Z' }, { unexpected: 'true' }]) {
    assert.throws(() => orderQuery(query), { status: 400 });
  }
});

test('numbered finance pagination counts the filtered orders and clamps out-of-range pages', async () => {
  const cursor = randomUUID();
  assert.throws(() => orderQuery({ page: '2', cursor }), { status: 400 });
  assert.throws(() => orderQuery({ page: '0' }), { status: 400 });
  assert.equal(orderQuery({ cursor }).requestedPage, undefined);
  let where;
  const tx = {
    subscriptionOrder: {
      count: async input => { where = input.where; return 26; },
      findMany: async input => {
        assert.deepEqual(input.where, where);
        assert.equal(input.where.status, 'refunded');
        assert.equal(input.skip, 25);
        assert.equal(input.take, 25);
        assert.deepEqual(input.orderBy, [{ created_at: 'desc' }, { id: 'desc' }]);
        return [];
      },
    },
    paymentReceipt: { groupBy: async () => [] },
  };
  assert.deepEqual(await listOrders(tx, orderQuery({ page: '9', status: 'refunded' })),
    { items: [], page: 2, pageCount: 2, pageSize: 25, total: 26 });
});

test('financial OpenAPI mutation contracts separate verified refunds from administrative decisions', () => {
  const paths = Object.entries(openApiDocument.paths).filter(([path]) => path.startsWith('/admin/finance'));
  assert.equal(paths.length, 13);
  for (const [, path] of paths) {
    for (const operation of Object.values(path)) assert.deepEqual(operation.security, [{ adminBearer: [] }]);
  }
  const approval = openApiDocument.paths['/admin/finance/orders/{id}/delivery-approvals'].post;
  assert.equal(approval.parameters.find(p => p.name === 'Idempotency-Key').required, true);
  const body = approval.requestBody.content['application/json'].schema;
  assert.deepEqual(body.required, ['receiptId']);
  assert.ok(body.properties.reason && body.properties.ticketId);
  assert.deepEqual(Object.keys(openApiDocument.paths['/admin/finance/orders/{id}/refunds']), ['get']);
});
