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

async function expectDatabaseError(
  tx: Prisma.TransactionClient,
  operation: () => Promise<unknown>,
  sqlState: string,
  diagnostic: string,
) {
  await tx.$executeRaw`SAVEPOINT invalid_auth_challenge`;
  try {
    await assert.rejects(operation, (error: unknown) => {
      assert.ok(error instanceof Prisma.PrismaClientKnownRequestError);
      assert.equal(error.code, 'P2010');
      const adapterError = error.meta?.driverAdapterError as
        { cause?: { originalCode?: string; originalMessage?: string } } | undefined;
      const cause = adapterError?.cause;
      assert.equal(cause?.originalCode, sqlState);
      assert.ok(cause?.originalMessage?.includes(diagnostic), cause?.originalMessage);
      return true;
    });
  } finally {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT invalid_auth_challenge`;
    await tx.$executeRaw`RELEASE SAVEPOINT invalid_auth_challenge`;
  }
}

const fixtureTime = new Date('2026-01-01T00:00:00Z');
const expiresAt = new Date('2026-01-01T01:00:00Z');
const codeDigest = Buffer.from('persistence-test-fixture');

function insertChallenge(
  tx: Prisma.TransactionClient,
  purpose: string,
  registrationId: string | null,
  accountId: string | null,
) {
  return tx.$executeRaw`
    INSERT INTO "AuthChallenge" ("id", "purpose", "registration_id", "account_id",
      "mobile_key", "code_digest", "expires_at", "attempt_count", "resend_count")
    VALUES (${randomUUID()}::uuid, ${purpose}, ${registrationId}::uuid,
      ${accountId}::uuid, 'mobile-fixture', ${codeDigest}, ${expiresAt}, 0, 0)
  `;
}

test('AuthChallenge persistence on isolated PostgreSQL', async (t) => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: testConnectionString(), connectionTimeoutMillis: 5_000 }),
  });
  t.after(() => prisma.$disconnect());

  const [target] = await prisma.$queryRaw<{ db: string; role: string }[]>`
    SELECT current_database()::text AS db, current_user::text AS role
  `;
  assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });

  const registrationId = randomUUID();
  const accountId = randomUUID();
  const registrationChallengeId = randomUUID();
  const accountChallengeId = randomUUID();
  const rollback = new Error('Roll back auth challenge fixtures');

  await assert.rejects(prisma.$transaction(async (tx) => {
    const registration = await tx.registrationAttempt.create({ data: {
      id: registrationId, username_key: 'signup-fixture', mobile_key: 'signup-mobile-fixture',
      password_hash: 'unused-fixture-hash', pending_email_key: 'signup@example.test', expires_at: expiresAt,
    } });
    await tx.userAccount.create({ data: {
      id: accountId, username_key: `account-fixture-${accountId}`, mobile_key: `mobile-${accountId}`,
      mobile_verified_at: fixtureTime, registered_email_key: `${accountId}@example.test`, password_hash: 'unused-fixture-hash', status: 'active',
    } });

    await t.test('stores a registration challenge and a mobile-change challenge with their owners', async () => {
      const payload = { code_digest: codeDigest, expires_at: expiresAt, attempt_count: 0, resend_count: 0 };
      const signup = await tx.authChallenge.create({ data: {
        ...payload, id: registrationChallengeId, purpose: 'registration',
        registration: { connect: { id: registrationId } }, mobile_key: registration.mobile_key,
      } });
      assert.equal(signup.registration_id, registrationId);
      assert.equal(signup.account_id, null);
      assert.equal(signup.purpose, 'registration');
      assert.equal(signup.mobile_key, registration.mobile_key);
      assert.deepEqual(Buffer.from(signup.code_digest), codeDigest);
      assert.deepEqual(signup.expires_at, expiresAt);
      assert.equal(signup.attempt_count, 0);
      assert.equal(signup.resend_count, 0);
      assert.equal(signup.last_sent_at, null);
      assert.equal(signup.consumed_at, null);
      assert.equal(signup.revoked_at, null);

      const mobileChange = await tx.authChallenge.create({ data: {
        ...payload, id: accountChallengeId, purpose: 'mobile_change',
        account: { connect: { id: accountId } }, mobile_key: 'replacement-mobile-fixture',
        last_sent_at: fixtureTime, revoked_at: fixtureTime,
      } });
      assert.equal(mobileChange.registration_id, null);
      assert.equal(mobileChange.account_id, accountId);
      assert.equal(mobileChange.purpose, 'mobile_change');
      assert.deepEqual(mobileChange.last_sent_at, fixtureTime);
      assert.deepEqual(mobileChange.revoked_at, fixtureTime);
      const consumed = await tx.authChallenge.update({
        where: { id: registrationChallengeId }, data: { consumed_at: fixtureTime },
      });
      assert.deepEqual(consumed.consumed_at, fixtureTime);
    });

    await t.test('PostgreSQL rejects invalid purposes and incompatible owner combinations', async () => {
      for (const [purpose, reg, account] of [
        ['registration', null, accountId],
        ['mobile_change', registrationId, null],
        ['registration', null, null],
        ['mobile_change', null, null],
        ['registration', registrationId, accountId],
        ['mobile_change', registrationId, accountId],
        ['login', registrationId, null],
        ['login', null, null],
        ['login', registrationId, accountId],
        ['unapproved', registrationId, null],
        ['unapproved', null, accountId],
      ] as const) {
        await expectDatabaseError(tx, () => insertChallenge(tx, purpose, reg, account),
          '23514', 'AuthChallenge_owner_purpose_check');
      }
    });

    await t.test('foreign keys reject missing owners and preserve existing owner references', async () => {
      await expectDatabaseError(tx, () => insertChallenge(tx, 'registration', randomUUID(), null),
        '23503', 'AuthChallenge_registration_id_fkey');
      await expectDatabaseError(tx, () => insertChallenge(tx, 'mobile_change', null, randomUUID()),
        '23503', 'AuthChallenge_account_id_fkey');
      await expectDatabaseError(tx, () => tx.$executeRaw`
        DELETE FROM "RegistrationAttempt" WHERE "id" = ${registrationId}::uuid
      `, '23503', 'AuthChallenge_registration_id_fkey');
      await expectDatabaseError(tx, () => tx.$executeRaw`
        DELETE FROM "UserAccount" WHERE "id" = ${accountId}::uuid
      `, '23503', 'AuthChallenge_account_id_fkey');
    });

    await t.test('PostgreSQL rejects nulls in every required column', async () => {
      for (const column of ['id', 'purpose', 'mobile_key', 'code_digest', 'expires_at', 'attempt_count', 'resend_count']) {
        await expectDatabaseError(tx, () => tx.$executeRaw`
          UPDATE "AuthChallenge" SET ${Prisma.raw(`"${column}"`)} = NULL
          WHERE "id" = ${registrationChallengeId}::uuid
        `, '23502', `"${column}"`);
      }
    });

    throw rollback;
  }), (error) => error === rollback);

  assert.equal(await prisma.authChallenge.findUnique({ where: { id: registrationChallengeId } }), null);
  assert.equal(await prisma.authChallenge.findUnique({ where: { id: accountChallengeId } }), null);
  assert.equal(await prisma.registrationAttempt.findUnique({ where: { id: registrationId } }), null);
  assert.equal(await prisma.userAccount.findUnique({ where: { id: accountId } }), null);
});
