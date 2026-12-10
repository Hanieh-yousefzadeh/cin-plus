import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { selectMigrationTarget } from '../scripts/migrate-db.mjs';

const dev = 'postgresql://cin_plus_dev:dev%40pass@127.0.0.1:55432/cin_plus_dev';
const shadow = 'postgresql://cin_plus_shadow:shadow%23pass@127.0.0.1:55434/cin_plus_shadow';
const isolatedTest = 'postgresql://cin_plus_test:test@127.0.0.1:55433/cin_plus_test';
const deploy = 'postgresql://release:pass@db.example.test:5432/cin_plus?schema=public&sslmode=require';
const deployIdentity = 'release@db.example.test:5432/cin_plus?schema=public';

test('status selects development only and ignores shadow, test, and deployment settings', () => {
  assert.deepEqual(selectMigrationTarget('status', {
    DATABASE_URL: dev, TEST_DATABASE_URL: isolatedTest, SHADOW_DATABASE_URL: 'invalid', DEPLOY_DATABASE_URL: deploy,
  }), { url: dev });
  assert.throws(() => selectMigrationTarget('status', { TEST_DATABASE_URL: isolatedTest }), /DATABASE_URL is required/);
});

test('status and dev reject unexpected or ambiguous development targets', () => {
  for (const url of [
    isolatedTest, deploy, dev.replace('127.0.0.1', 'localhost'), dev.replace('127.0.0.1', 'db.example.test'),
    dev.replace(':55432', ''), dev.replace('/cin_plus_dev', '/other'), dev.replace('cin_plus_dev:', 'other:'),
    dev.replace('127.0.0.1', '127.0.0.1,db.example.test'), dev + '?host=db.example.test',
    dev + '?port=55433', dev + '#other', dev + '\n', dev.replace('dev%40pass', 'REPLACE_WITH_PASSWORD'),
    dev.replace('dev%40pass', '%FF'), dev.replace('dev%40pass', 'secret%00'),
  ]) {
    for (const action of ['status', 'dev']) {
      assert.throws(() => selectMigrationTarget(action, { DATABASE_URL: url, SHADOW_DATABASE_URL: shadow }),
        error => !error.message.includes(url) && !error.message.includes('dev%40pass'));
    }
  }
});

test('dev requires a dedicated shadow identity', () => {
  assert.deepEqual(selectMigrationTarget('dev', { DATABASE_URL: dev, SHADOW_DATABASE_URL: shadow }),
    { url: dev, shadowUrl: shadow });
  assert.throws(() => selectMigrationTarget('dev', { DATABASE_URL: dev }), /SHADOW_DATABASE_URL is required/);
  for (const url of [dev, isolatedTest, shadow.replace('55434', '55432'),
    shadow.replace('/cin_plus_shadow', '/cin_plus_dev'), shadow + '?host=db.example.test']) {
    assert.throws(() => selectMigrationTarget('dev', { DATABASE_URL: dev, SHADOW_DATABASE_URL: url }), /SHADOW_DATABASE_URL/);
  }
});

test('deploy uses only an explicit matching deployment identity and strips shadow data', () => {
  assert.deepEqual(selectMigrationTarget('deploy', {
    DATABASE_URL: dev, TEST_DATABASE_URL: isolatedTest, SHADOW_DATABASE_URL: shadow,
    DEPLOY_DATABASE_URL: deploy, DEPLOY_DATABASE_TARGET: deployIdentity,
  }), { url: deploy });
  assert.throws(() => selectMigrationTarget('deploy', { DATABASE_URL: dev }), /DEPLOY_DATABASE_TARGET is required/);
  assert.throws(() => selectMigrationTarget('deploy', {
    DATABASE_URL: dev, DEPLOY_DATABASE_TARGET: deployIdentity,
  }), /DEPLOY_DATABASE_URL is required/);
  assert.throws(() => selectMigrationTarget('deploy', {
    DEPLOY_DATABASE_URL: deploy, DEPLOY_DATABASE_TARGET: 'release@other.example.test:5432/cin_plus?schema=public',
  }), /does not match/);
  for (const [url, identity] of [[dev + '?schema=public', 'cin_plus_dev@127.0.0.1:55432/cin_plus_dev?schema=public'],
    [isolatedTest + '?schema=public', 'cin_plus_test@127.0.0.1:55433/cin_plus_test?schema=public']]) {
    assert.throws(() => selectMigrationTarget('deploy', {
      DEPLOY_DATABASE_URL: url, DEPLOY_DATABASE_TARGET: identity,
    }), /separate database target/);
  }
  for (const query of ['&host=other.example.test', '&options=-csearch_path=other']) {
    assert.throws(() => selectMigrationTarget('deploy', {
      DEPLOY_DATABASE_URL: deploy + query, DEPLOY_DATABASE_TARGET: deployIdentity,
    }), /unsupported or repeated/);
  }
});

test('deploy rejects canonical and alternative loopback spellings', () => {
  for (const host of ['127.0.0.1', '127.42.5.9', 'localhost', '[0:0:0:0:0:0:0:1]', '[::1]',
    '[::ffff:127.0.0.1]', '[::ffff:7fff:ffff]', '127.1']) {
    assert.throws(() => selectMigrationTarget('deploy', {
      DEPLOY_DATABASE_URL: deploy.replace('db.example.test', host),
      DEPLOY_DATABASE_TARGET: deployIdentity.replace('db.example.test', host),
    }), /separate database target/, host);
  }
});

test('deploy accepts non-loopback IPv4 and IPv6 targets with canonical identities', () => {
  for (const [host, canonical] of [['192.0.2.10', '192.0.2.10'], ['[2001:0db8:0:0:0:0:0:1]', '[2001:db8::1]']]) {
    const url = deploy.replace('db.example.test', host);
    assert.deepEqual(selectMigrationTarget('deploy', {
      DEPLOY_DATABASE_URL: url,
      DEPLOY_DATABASE_TARGET: deployIdentity.replace('db.example.test', canonical),
    }), { url: deploy.replace('db.example.test', canonical) });
  }
});

test('deploy passes the validated hostname for noncanonical numeric IPv4', () => {
  const hostname = '192.0.2.10';
  for (const rawHost of ['0xc000020a', '3221225994', '0300.0.2.012', '192.0.522']) {
    const input = deploy.replace('db.example.test', rawHost);
    const result = selectMigrationTarget('deploy', {
      DEPLOY_DATABASE_URL: input,
      DEPLOY_DATABASE_TARGET: deployIdentity.replace('db.example.test', hostname),
    });
    assert.equal(new URL(result.url).hostname, hostname);
    assert.equal(result.url, deploy.replace('db.example.test', hostname));
    assert.throws(() => selectMigrationTarget('deploy', {
      DEPLOY_DATABASE_URL: input,
      DEPLOY_DATABASE_TARGET: deployIdentity.replace('db.example.test', rawHost),
    }), /does not match/);
  }
});

test('deploy requires the same single explicit schema in both settings', () => {
  assert.deepEqual(selectMigrationTarget('deploy', {
    DEPLOY_DATABASE_URL: deploy, DEPLOY_DATABASE_TARGET: deployIdentity,
  }), { url: deploy });
  assert.throws(() => selectMigrationTarget('deploy', {
    DEPLOY_DATABASE_URL: deploy.replace('schema=public', 'schema=other'), DEPLOY_DATABASE_TARGET: deployIdentity,
  }), /including its schema/);
  assert.throws(() => selectMigrationTarget('deploy', {
    DEPLOY_DATABASE_URL: deploy.replace('schema=public&', ''), DEPLOY_DATABASE_TARGET: deployIdentity,
  }), /requires an explicit schema/);
  assert.throws(() => selectMigrationTarget('deploy', {
    DEPLOY_DATABASE_URL: deploy, DEPLOY_DATABASE_TARGET: deployIdentity.replace('?schema=public', ''),
  }), /including its schema/);
  for (const duplicate of ['&schema=public', '&schema=other', '&%73chema=other']) {
    assert.throws(() => selectMigrationTarget('deploy', {
      DEPLOY_DATABASE_URL: deploy + duplicate, DEPLOY_DATABASE_TARGET: deployIdentity,
    }), /unsupported or repeated/);
  }
});

test('launcher rejects extra arguments before invoking Prisma', () => {
  const script = fileURLToPath(new URL('../scripts/migrate-db.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, 'status', '--url', deploy], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /without extra arguments/);
  assert.ok(!result.stderr.includes(deploy));
});

test('deployment launcher rejects missing deployment credentials despite a development URL', () => {
  const script = fileURLToPath(new URL('../scripts/migrate-db.mjs', import.meta.url));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^deploy_database_/i.test(key)));
  const result = spawnSync(process.execPath, [script, 'deploy'], {
    encoding: 'utf8',
    env: { ...env, DATABASE_URL: dev, DEPLOY_DATABASE_TARGET: deployIdentity },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DEPLOY_DATABASE_URL is required/);
  assert.ok(!result.stderr.includes(dev));
});
