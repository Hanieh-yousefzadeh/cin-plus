import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';

async function checkDatabase(connectionString: string): Promise<void> {
  const adapter = new PrismaPg({ connectionString, connectionTimeoutMillis: 5_000 });
  const prisma = new PrismaClient({ adapter });

  try {
    await prisma.$connect();
    const rows = await prisma.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok`;
    if (rows.length !== 1 || rows[0].ok !== 1) {
      throw new Error('Unexpected PostgreSQL response.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

const target = process.argv[2] ?? 'dev';
if (process.argv.length > 3 || (target !== 'dev' && target !== 'test')) {
  console.error('Usage: db:check [dev|test]');
  process.exitCode = 1;
} else {
  const urlKey = target === 'test' ? 'TEST_DATABASE_URL' : 'DATABASE_URL';
  const connectionString = process.env[urlKey];
  if (!connectionString) {
    console.error(`${urlKey} must be set for the ${target} database check.`);
    process.exitCode = 1;
  } else {
    try {
      await checkDatabase(connectionString);
      console.log(`PostgreSQL connection and SELECT 1 succeeded (${target}).`);
    } catch {
      console.error(`PostgreSQL check failed (${target}). Verify that the local service is running and ${urlKey} is correct.`);
      process.exitCode = 1;
    }
  }
}
