import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../src/generated/prisma/client.ts';

function testConnectionString(): string {
  const value = process.env.TEST_DATABASE_URL;
  const url = URL.parse(value ?? '');
  if (!url || !['postgresql:', 'postgres:'].includes(url.protocol)
      || url.hostname !== '127.0.0.1' || url.port !== '55433'
      || url.pathname !== '/cin_plus_test' || url.username !== 'cin_plus_test'
      || url.search || url.hash || !value) {
    throw new Error('Set TEST_DATABASE_URL to the isolated local Compose test database.');
  }
  return value;
}

const fixtureTime = new Date('2026-01-01T00:00:00Z');
const expiresAt = new Date('2026-01-01T01:00:00Z');
const rollback = new Error('Roll back database integration fixtures');

function userFixture() {
  const id = randomUUID();
  return {
    id,
    username_key: `fixture-${id}`,
    mobile_key: `test-mobile-${id}`,
    registered_email_key: `${id}@example.test`,
    mobile_verified_at: fixtureTime,
    password_hash: 'unused-test-fixture',
    status: 'active',
  };
}

function adminFixture() {
  const id = randomUUID();
  return { id, username_key: `fixture-admin-${id}`, password_hash: 'unused-test-fixture' };
}

type Owner = { domain: string | null; userId: string | null; adminId: string | null };

function insertSession(tx: Prisma.TransactionClient, owner: Owner, digest = Buffer.from(randomUUID())) {
  return tx.$executeRaw`
    INSERT INTO "AuthSession" ("id", "user_id", "admin_id", "domain", "token_digest", "created_at", "expires_at")
    VALUES (${randomUUID()}::uuid, ${owner.userId}::uuid, ${owner.adminId}::uuid, ${owner.domain}, ${digest}, ${fixtureTime}, ${expiresAt})
  `;
}

function insertAttempt(tx: Prisma.TransactionClient, owner: Owner) {
  return tx.$executeRaw`
    INSERT INTO "LoginAttempt" ("id", "user_id", "admin_id", "domain", "occurred_at", "outcome")
    VALUES (${randomUUID()}::uuid, ${owner.userId}::uuid, ${owner.adminId}::uuid, ${owner.domain}, ${fixtureTime}, 'failure')
  `;
}

async function expectDatabaseError(
  tx: Prisma.TransactionClient,
  operation: () => Promise<unknown>,
  sqlState: string,
  diagnostic?: string,
) {
  await tx.$executeRaw`SAVEPOINT invalid_record`;
  try {
    await assert.rejects(operation, (error: unknown) => {
      assert.ok(error instanceof Prisma.PrismaClientKnownRequestError);
      assert.equal(error.code, 'P2010');
      const adapterError = error.meta?.driverAdapterError as
        { cause?: { originalCode?: string; originalMessage?: string } } | undefined;
      const cause = adapterError?.cause;
      assert.equal(cause?.originalCode, sqlState);
      if (diagnostic) {
        assert.ok(cause?.originalMessage?.includes(diagnostic), cause?.originalMessage);
      }
      return true;
    });
  } finally {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT invalid_record`;
    await tx.$executeRaw`RELEASE SAVEPOINT invalid_record`;
  }
}

test('account and authentication persistence on isolated PostgreSQL', async (t) => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: testConnectionString(), connectionTimeoutMillis: 5_000 }),
  });
  t.after(() => prisma.$disconnect());

  const [target] = await prisma.$queryRaw<{ db: string; role: string }[]>`
    SELECT current_database()::text AS db, current_user::text AS role
  `;
  assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });

  async function withFixtures(run: (tx: Prisma.TransactionClient) => Promise<void>) {
    await assert.rejects(prisma.$transaction(async (tx) => {
      await run(tx);
      throw rollback;
    }), (error) => error === rollback);
  }

  await t.test('creates ordinary and admin accounts and rejects a second admin', () => withFixtures(async (tx) => {
    const user = userFixture();
    const admin = adminFixture();
    assert.equal((await tx.userAccount.create({ data: user })).id, user.id);
    assert.equal((await tx.adminAccount.create({ data: admin })).id, admin.id);
    await expectDatabaseError(tx, () => tx.$executeRaw`
      INSERT INTO "AdminAccount" ("id", "username_key", "password_hash")
      VALUES (${randomUUID()}::uuid, 'second-admin', 'unused-test-fixture')
    `, '23505', 'AdminAccount_singleton_idx');
  }));

  await t.test('enforces global username, mobile and email uniqueness before and after soft deletion', () => withFixtures(async (tx) => {
    const user = await tx.userAccount.create({
      data: { ...userFixture(), verified_email_key: 'verified@example.test', pending_email_key: 'pending@example.test' },
    });
    async function rejectDuplicateKeys() {
      const candidate = userFixture();
      for (const key of ['username_key', 'mobile_key', 'registered_email_key'] as const) {
        const duplicate = { ...candidate, [key]: user[key] };
        await expectDatabaseError(tx, () => tx.$executeRaw`
          INSERT INTO "UserAccount" ("id", "username_key", "mobile_key", "registered_email_key", "mobile_verified_at", "password_hash", "status")
          VALUES (${duplicate.id}::uuid, ${duplicate.username_key}, ${duplicate.mobile_key}, ${duplicate.registered_email_key}, ${fixtureTime}, 'unused-test-fixture', 'active')
        `, '23505', `UserAccount_${key}_key`);
      }
    }
    await rejectDuplicateKeys();
    await expectDatabaseError(tx, () => tx.$executeRaw`
      UPDATE "UserAccount" SET "username_key" = 'different-name', "status" = 'deleted',
        "deleted_at" = ${fixtureTime} WHERE "id" = ${user.id}::uuid
    `, '23514', 'Deleted account identifiers must remain reserved');
    await tx.userAccount.update({ where: { id: user.id }, data: { status: 'deleted', deleted_at: fixtureTime } });
    await rejectDuplicateKeys();

    await expectDatabaseError(tx, () => tx.$executeRaw`
      UPDATE "UserAccount" SET "username_key" = 'different-name' WHERE "id" = ${user.id}::uuid
    `, '23514', 'Deleted account identifiers must remain reserved');
    await expectDatabaseError(tx, () => tx.$executeRaw`
      UPDATE "UserAccount" SET "mobile_key" = 'different-mobile' WHERE "id" = ${user.id}::uuid
    `, '23514', 'Deleted account identifiers must remain reserved');
    await expectDatabaseError(tx, () => tx.$executeRaw`
      UPDATE "UserAccount" SET "registered_email_key" = 'different@example.test' WHERE "id" = ${user.id}::uuid
    `, '23514', 'Deleted account identifiers must remain reserved');
    await expectDatabaseError(tx, () => tx.$executeRaw`
      DELETE FROM "UserAccount" WHERE "id" = ${user.id}::uuid
    `, '23514', 'Deleted account identifiers must remain reserved');
    await expectDatabaseError(tx, () => tx.$executeRaw`
      UPDATE "UserAccount" SET "status" = 'active', "deleted_at" = NULL WHERE "id" = ${user.id}::uuid
    `, '23514', 'Deleted account identifiers must remain reserved');

    const cleaned = await tx.userAccount.update({
      where: { id: user.id },
      data: { verified_email_key: null, pending_email_key: null },
    });
    assert.equal(cleaned.username_key, user.username_key);
    assert.equal(cleaned.mobile_key, user.mobile_key);
    assert.equal(cleaned.verified_email_key, null);
    assert.equal(cleaned.pending_email_key, null);
  }));

  await t.test('enforces status timestamps and keeps temporary locking independent', () => withFixtures(async (tx) => {
    const user = await tx.userAccount.create({ data: { ...userFixture(), login_locked_until: expiresAt } });
    assert.equal(user.status, 'active');
    assert.equal(user.blocked_at, null);
    assert.deepEqual(user.login_locked_until, expiresAt);

    for (const [status, blockedAt, deletedAt] of [
      ['blocked', null, null],
      ['active', fixtureTime, null],
      ['deleted', null, null],
      ['active', null, fixtureTime],
      ['locked', null, null],
    ] as const) {
      await expectDatabaseError(tx, () => tx.$executeRaw`
        UPDATE "UserAccount" SET "status" = ${status}, "blocked_at" = ${blockedAt}::timestamptz,
          "deleted_at" = ${deletedAt}::timestamptz WHERE "id" = ${user.id}::uuid
      `, '23514', 'UserAccount_status_timestamps_check');
    }

    await tx.userAccount.update({ where: { id: user.id }, data: {
      status: 'blocked', blocked_at: fixtureTime, login_locked_until: null,
    } });
    const deleted = await tx.userAccount.update({ where: { id: user.id }, data: { status: 'deleted', deleted_at: fixtureTime } });
    assert.deepEqual(deleted.blocked_at, fixtureTime);
  }));

  await t.test('AuthSession requires one existing owner in the matching domain', () => withFixtures(async (tx) => {
    const { id: userId } = await tx.userAccount.create({ data: userFixture() });
    const { id: adminId } = await tx.adminAccount.create({ data: adminFixture() });
    const digest = Buffer.from(randomUUID());
    assert.equal(await insertSession(tx, { domain: 'user', userId, adminId: null }, digest), 1);
    assert.equal(await insertSession(tx, { domain: 'admin', userId: null, adminId }), 1);

    for (const owner of [
      { domain: 'user', userId: null, adminId: null },
      { domain: 'user', userId, adminId },
      { domain: 'admin', userId, adminId: null },
      { domain: 'user', userId: null, adminId },
      { domain: 'other', userId, adminId: null },
    ]) {
      await expectDatabaseError(tx, () => insertSession(tx, owner), '23514', 'AuthSession_owner_domain_check');
    }
    await expectDatabaseError(tx, () => insertSession(tx, { domain: null, userId, adminId: null }), '23502');
    await expectDatabaseError(tx, () => insertSession(tx, { domain: 'user', userId: randomUUID(), adminId: null }), '23503', 'AuthSession_user_id_fkey');
    await expectDatabaseError(tx, () => insertSession(tx, { domain: 'admin', userId: null, adminId: randomUUID() }), '23503', 'AuthSession_admin_id_fkey');
    await expectDatabaseError(tx, () => insertSession(tx, { domain: 'admin', userId: null, adminId }, digest), '23505', 'AuthSession_token_digest_key');
  }));

  await t.test('LoginAttempt allows an unknown identifier in either domain and rejects mismatched owners', () => withFixtures(async (tx) => {
    const { id: userId } = await tx.userAccount.create({ data: userFixture() });
    const { id: adminId } = await tx.adminAccount.create({ data: adminFixture() });
    for (const owner of [
      { domain: 'user', userId, adminId: null },
      { domain: 'admin', userId: null, adminId },
      { domain: 'user', userId: null, adminId: null },
      { domain: 'admin', userId: null, adminId: null },
    ]) {
      assert.equal(await insertAttempt(tx, owner), 1);
    }
    for (const owner of [
      { domain: 'user', userId, adminId },
      { domain: 'admin', userId, adminId: null },
      { domain: 'user', userId: null, adminId },
      { domain: 'other', userId: null, adminId: null },
    ]) {
      await expectDatabaseError(tx, () => insertAttempt(tx, owner), '23514', 'LoginAttempt_owner_domain_check');
    }
    await expectDatabaseError(tx, () => insertAttempt(tx, { domain: null, userId: null, adminId: null }), '23502');
    await expectDatabaseError(tx, () => insertAttempt(tx, { domain: 'user', userId: randomUUID(), adminId: null }), '23503', 'LoginAttempt_user_id_fkey');
    await expectDatabaseError(tx, () => insertAttempt(tx, { domain: 'admin', userId: null, adminId: randomUUID() }), '23503', 'LoginAttempt_admin_id_fkey');
  }));

  assert.equal(await prisma.userAccount.count(), 0);
  assert.equal(await prisma.adminAccount.count(), 0);
  assert.equal(await prisma.authSession.count(), 0);
  assert.equal(await prisma.loginAttempt.count(), 0);
});
