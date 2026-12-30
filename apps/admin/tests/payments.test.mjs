import assert from 'node:assert/strict';
import { test } from 'node:test';
import { jalaliMonth, paymentHref, paymentStatuses, readPaymentFilters } from '../features/billing/payment-filters.ts';

const id = '582d4ccd-0b2c-43c7-82fd-5dde9b2a6023';

test('payment filters forward real API fields and preserve filters in numbered links', () => {
  const filters = readPaymentFilters({ q: ' PAY/42 ', status: 'refunded', planId: id, from: '2026-12-01', to: '2026-12-30' });
  assert.equal(filters.invalid, false);
  assert.deepEqual(Object.fromEntries(filters.api), {
    limit: '25', page: '1', reference: 'PAY/42', status: 'refunded', planId: id,
    from: '2026-12-01T00:00:00.000Z', to: '2026-12-31T00:00:00.000Z',
  });
  const next = new URL(paymentHref(filters, 2), 'http://local.test');
  assert.equal(next.searchParams.get('page'), '2');
  assert.equal(next.searchParams.get('q'), 'PAY/42');
  assert.equal(next.searchParams.get('status'), 'refunded');
  assert.equal(next.searchParams.get('planId'), id);
  assert.equal(next.searchParams.get('from'), '2026-12-01');
  assert.ok(!new URL(paymentHref(filters), 'http://local.test').searchParams.has('page'));
  assert.equal(readPaymentFilters(Object.fromEntries(next.searchParams)).api.get('page'), '2');
  assert.equal(readPaymentFilters({ q: id }).api.get('orderId'), id);
});

test('invalid or ambiguous payment filters are rejected and inactive badges share a tone', () => {
  for (const query of [{ status: 'active' }, { page: ['1', '2'] }, { page: '0' }, { planId: 'unknown' },
    { from: '2026-02-29' }, { from: '2026-02-20', to: '2026-02-19' }]) {
    assert.equal(readPaymentFilters(query).invalid, true);
  }
  for (const status of ['cancelled', 'expired', 'refunded']) {
    assert.equal(paymentStatuses[status].tone, 'inactive');
  }
});
test('Jalali calendar starts weeks on Saturday and navigates over Nowruz', () => {
  const farvardin = jalaliMonth('2024-04-05');
  assert.match(farvardin.title, /فروردین/);
  assert.equal(farvardin.leading, 4);
  assert.equal(farvardin.dates[0], '2024-03-20');
  assert.equal(farvardin.dates.length, 31);
  assert.equal(jalaliMonth('2024-04-05', 1).dates[0], '2024-04-20');
  const esfand = jalaliMonth('2024-04-05', -1);
  assert.match(esfand.title, /اسفند/);
  assert.equal(esfand.dates.length, 29);
  assert.equal(esfand.dates.at(-1), '2024-03-19');
  const filtered = readPaymentFilters({ from: farvardin.dates[0], to: farvardin.dates[0] });
  assert.equal(filtered.api.get('from'), '2024-03-20T00:00:00.000Z');
  assert.equal(filtered.api.get('to'), '2024-03-21T00:00:00.000Z');
});
