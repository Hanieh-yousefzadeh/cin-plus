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
  await tx.$executeRaw`SAVEPOINT invalid_registration_attempt`;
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
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT invalid_registration_attempt`;
    await tx.$executeRaw`RELEASE SAVEPOINT invalid_registration_attempt`;
  }
}

test('RegistrationAttempt persistence on isolated PostgreSQL', async (t) => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: testConnectionString(), connectionTimeoutMillis: 5_000 }),
  });
  t.after(() => prisma.$disconnect());

  const [target] = await prisma.$queryRaw<{ db: string; role: string }[]>`
    SELECT current_database()::text AS db, current_user::text AS role
  `;
  assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });

  const id = randomUUID();
  const expiresAt = new Date('2026-01-01T01:00:00Z');
  const completedAt = new Date('2026-01-01T00:30:00Z');
  const rollback = new Error('Roll back registration attempt fixtures');
  await assert.rejects(prisma.$transaction(async (tx) => {
    const attempt = await tx.registrationAttempt.create({
      data: {
        id,
        username_key: `registration-fixture-${id}`,
        mobile_key: `test-mobile-${id}`,
        password_hash: 'unused-fixture-hash',
        pending_email_key: 'signup@example.test',
        expires_at: expiresAt,
      },
    });

    await t.test('stores required fields and round-trips the optional completion time', async () => {
      assert.equal(attempt.id, id);
      assert.equal(attempt.username_key, `registration-fixture-${id}`);
      assert.equal(attempt.mobile_key, `test-mobile-${id}`);
      assert.equal(attempt.password_hash, 'unused-fixture-hash');
      assert.deepEqual(attempt.expires_at, expiresAt);
      assert.equal(attempt.pending_email_key, 'signup@example.test');
      assert.equal(attempt.completed_at, null);

      await tx.registrationAttempt.update({
        where: { id },
        data: { pending_email_key: 'pending@example.test', completed_at: completedAt },
      });
      const saved = await tx.registrationAttempt.findUniqueOrThrow({ where: { id } });
      assert.equal(saved.pending_email_key, 'pending@example.test');
      assert.deepEqual(saved.completed_at, completedAt);
    });

    await t.test('PostgreSQL rejects nulls for every required column', async () => {
      for (const column of ['id', 'username_key', 'mobile_key', 'password_hash', 'expires_at', 'pending_email_key']) {
        await expectDatabaseError(tx, () => tx.$executeRaw`
          UPDATE "RegistrationAttempt" SET ${Prisma.raw(`"${column}"`)} = NULL WHERE "id" = ${id}::uuid
        `, '23502', `"${column}"`);
      }
    });

    await t.test('PostgreSQL rejects a duplicate primary key', async () => {
      await expectDatabaseError(tx, () => tx.$executeRaw`
        INSERT INTO "RegistrationAttempt" ("id", "username_key", "mobile_key", "password_hash", "expires_at", "pending_email_key")
        VALUES (${id}::uuid, 'other-fixture', 'other-test-mobile', 'unused-fixture-hash', ${expiresAt}, 'another@example.test')
      `, '23505', 'RegistrationAttempt_pkey');
    });

    throw rollback;
  }), (error) => error === rollback);

  assert.equal(await prisma.registrationAttempt.findUnique({ where: { id } }), null);
});
