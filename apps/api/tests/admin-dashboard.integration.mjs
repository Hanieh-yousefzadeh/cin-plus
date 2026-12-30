import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { dashboardOverview } from '../src/admin-dashboard/overview.ts';
import { adminDashboardPaths } from '../src/admin-dashboard/openapi.ts';
import { disconnectDatabase, getDatabase } from '../src/database.ts';

test('dashboard counts ended accounts once and excludes renewed and future-only accounts', async t => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.equal(url.host, '127.0.0.1:55433');
  assert.equal(url.pathname, '/cin_plus_test');
  assert.equal(url.username, 'cin_plus_test');
  assert.equal(url.search + url.hash, '');
  const db = getDatabase(url.href);
  t.after(disconnectDatabase);
  const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(identity, { db: 'cin_plus_test', role: 'cin_plus_test' });

  const rollback = new Error('Discard dashboard fixtures');
  await assert.rejects(db.$transaction(async tx => {
    const admin = randomUUID();
    await tx.adminAccount.create({ data: { id: admin, username_key: admin, password_hash: 'fixture' } });
    const baseline = (await dashboardOverview(tx, admin, '30d', 'current')).metrics;
    const [ended, renewed, future] = Array.from({ length: 3 }, randomUUID);
    await tx.userAccount.createMany({ data: [ended, renewed, future].map(id => ({
      id, username_key: id, mobile_key: id, mobile_verified_at: new Date(),
      registered_email_key: id + '@example.test', password_hash: 'fixture', status: 'active',
    })) });
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const period = (user_id, queue_position, starts, ends) => ({
      id: randomUUID(), user_id, queue_position, origin: 'manual', duration_value: 1, duration_unit: 'month',
      starts_at: new Date(now + starts * day), ends_at: new Date(now + ends * day),
    });
    await tx.subscriptionPeriod.createMany({ data: [
      period(ended, 1n, -90, -60), period(ended, 2n, -60, -30),
      period(renewed, 1n, -45, -15), period(renewed, 2n, -15, 15), period(future, 1n, 5, 35),
    ] });
    const { metrics } = await dashboardOverview(tx, admin, '30d', 'current');
    assert.equal(metrics.expiredSubscriptions, baseline.expiredSubscriptions + 1);
    assert.equal(metrics.activeSubscriptions, baseline.activeSubscriptions + 1);
    const schema = adminDashboardPaths['/admin/dashboard'].get.responses[200].content['application/json'].schema;
    assert.equal(schema.properties.metrics.properties.expiredSubscriptions.minimum, 0);
    throw rollback;
  }, { isolationLevel: 'RepeatableRead' }), error => error === rollback);
});
