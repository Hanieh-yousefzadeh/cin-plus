import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { disconnectDatabase, getDatabase } from '../dist/database.js';

async function isolatedDatabase() {
  const url = URL.parse(process.env.TEST_DATABASE_URL ?? '');
  assert.ok(url && ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === '127.0.0.1'
    && url.port === '55433' && url.username === 'cin_plus_test' && url.pathname === '/cin_plus_test'
    && !url.search && !url.hash);
  const db = getDatabase(url.href);
  const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(identity, { db: 'cin_plus_test', role: 'cin_plus_test' });
  return db;
}

async function createAccount(db, id) {
  return db.userAccount.create({ data: {
    id, username_key: 'request-' + id, mobile_key: id, mobile_verified_at: new Date(),
    registered_email_key: id + '@example.test', password_hash: 'fixture', status: 'active',
  } });
}

test('Content request constraints on isolated PostgreSQL', async t => {
  const db = await isolatedDatabase();
  const title = 'fixture-' + randomUUID();
  const account = randomUUID();
  const admin = randomUUID();
  t.after(async () => {
    try {
      await db.contentRequest.deleteMany({ where: { account_id: account } });
      await db.contentRequestGroup.deleteMany({ where: { normalized_title: title } });
      await db.userAccount.deleteMany({ where: { id: account } });
      await db.adminAccount.deleteMany({ where: { id: admin } });
    } finally {
      await disconnectDatabase();
    }
  });
  await createAccount(db, account);
  await db.adminAccount.create({ data: { id: admin, username_key: 'request-fixture', password_hash: 'fixture' } });
  const group = (kind = 'movie', year) => ({ id: randomUUID(), normalized_title: title, kind, year });
  const pending = await db.contentRequestGroup.create({ data: group() });
  await assert.rejects(db.contentRequestGroup.create({ data: group() }), { code: 'P2002' });
  await db.contentRequestGroup.create({ data: group('series') });
  await db.contentRequestGroup.create({ data: group('movie', 2002) });
  await db.contentRequestGroup.create({ data: group('movie', 2003) });
  await assert.rejects(db.contentRequestGroup.create({ data: group('movie', 2002) }), { code: 'P2002' });
  const request = { account_id: account, group_id: pending.id, title };
  await db.contentRequest.create({ data: { ...request, id: randomUUID() } });
  await assert.rejects(db.contentRequest.create({ data: { ...request, id: randomUUID() } }), { code: 'P2002' });
  for (const invalid of [{ account_id: randomUUID() }, { group_id: randomUUID() }]) {
    await assert.rejects(db.contentRequest.create({ data: { ...request, ...invalid, id: randomUUID() } }), { code: 'P2003' });
  }
  await assert.rejects(db.contentRequestGroup.update({ where: { id: pending.id }, data: { status: 'accepted' } }), error => error.code === 'P2004' || error.meta?.driverAdapterError?.cause?.originalCode === '23514');
  await db.contentRequestGroup.update({ where: { id: pending.id }, data: {
    status: 'accepted', decided_at: new Date(), decided_by: admin,
  } });
  assert.notEqual((await db.contentRequestGroup.create({ data: group() })).id, pending.id);
  await assert.rejects(db.userAccount.delete({ where: { id: account } }), { code: 'P2003' });
  const rollback = new Error('Roll back fixture soft deletion');
  await assert.rejects(db.$transaction(async tx => {
    await tx.userAccount.update({ where: { id: account }, data: { status: 'deleted', deleted_at: new Date() } });
    assert.equal(await tx.contentRequest.count({ where: { account_id: account, group_id: pending.id } }), 1);
    throw rollback;
  }), error => error === rollback);
});
