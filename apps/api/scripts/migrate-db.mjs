import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isIP } from 'node:net';
import { dirname, resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const development = 'cin_plus_dev@127.0.0.1:55432/cin_plus_dev';
const shadow = 'cin_plus_shadow@127.0.0.1:55434/cin_plus_shadow';
const localIdentifiers = new Set(['cin_plus_dev', 'cin_plus_test', 'cin_plus_shadow']);
const localEnv = new URL('../../../.env', import.meta.url);
const apiRoot = fileURLToPath(new URL('../', import.meta.url));
const config = fileURLToPath(new URL('../prisma.migrate.config.ts', import.meta.url));

function parseTarget(value, name, allowOptions = false) {
  if (!value) throw new Error(`${name} is required.`);
  // Require one explicit host, port, database, and role. Structural URL characters
  // in passwords must be encoded before Prisma receives the connection string.
  const match = /^postgres(?:ql)?:\/\/([a-zA-Z0-9_.-]+):((?:[a-zA-Z0-9_.~!$&'()*+,;=-]|%[0-9a-fA-F]{2})+)@(\[[0-9a-fA-F:.]+\]|[a-zA-Z0-9.-]+):([1-9]\d{0,4})\/([a-zA-Z0-9_.-]+)(\?[^\s#]+)?$/.exec(value);
  if (!match || match[0] !== value || Number(match[4]) > 65535) {
    throw new Error(`${name} must specify one unambiguous PostgreSQL target.`);
  }
  const [, role, encodedPassword, host, port, database, query] = match;
  let password;
  let url;
  let hostname = host.toLowerCase();
  try {
    password = decodeURIComponent(encodedPassword);
    url = new URL(value);
    // HTTP is a special URL scheme, so Node canonicalizes IPv4 as well as IPv6.
    if (allowOptions) hostname = new URL(`http://${hostname}`).hostname;
  } catch {
    throw new Error(`${name} contains an invalid URL or password encoding.`);
  }
  if (/REPLACE_WITH/i.test(password) || /[\u0000-\u001f\u007f]/.test(password)) {
    throw new Error(`${name} requires a valid, non-placeholder password.`);
  }
  const params = new URLSearchParams(query);
  if (query) {
    const options = [...params];
    const keys = new Set(options.map(([key]) => key));
    if (!allowOptions || keys.size !== options.length || options.some(([key, value]) =>
      !(key === 'schema' && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) &&
      !(key === 'sslmode' && value === 'require'))) {
      throw new Error(`${name} contains unsupported or repeated connection options.`);
    }
  }
  const schema = params.get('schema');
  if (allowOptions && !schema) throw new Error(`${name} requires an explicit schema option.`);
  const identity = `${role}@${hostname}:${port}/${database}`;
  if (allowOptions) {
    url.hostname = hostname;
    if (url.hostname !== hostname) throw new Error(`${name} could not use the validated hostname.`);
  }
  return { identity: schema ? `${identity}?schema=${schema}` : identity, host: hostname, role, database, url: url.href };
}

function isLocalDeploymentHost(host) {
  return host === 'localhost' || host === 'localhost.' || host === '0.0.0.0' ||
    (isIP(host) === 4 && host.startsWith('127.')) || host === '[::1]' || host === '[::]' ||
    /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]+\]$/.test(host);
}

export function selectMigrationTarget(action, env) {
  if (!['status', 'dev', 'deploy'].includes(action)) throw new Error('Unknown migration command.');
  if (action === 'deploy') {
    if (!env.DEPLOY_DATABASE_TARGET) throw new Error('DEPLOY_DATABASE_TARGET is required (role@host:port/database?schema=name).');
    const target = parseTarget(env.DEPLOY_DATABASE_URL, 'DEPLOY_DATABASE_URL', true);
    if (localIdentifiers.has(target.role.toLowerCase()) || localIdentifiers.has(target.database.toLowerCase()) ||
        isLocalDeploymentHost(target.host)) {
      throw new Error('Deployment requires a separate database target.');
    }
    if (target.identity !== env.DEPLOY_DATABASE_TARGET) {
      throw new Error('DEPLOY_DATABASE_URL does not match DEPLOY_DATABASE_TARGET, including its schema.');
    }
    return { url: target.url };
  }

  const target = parseTarget(env.DATABASE_URL, 'DATABASE_URL');
  if (target.identity !== development) throw new Error(`DATABASE_URL must target ${development}.`);
  if (action === 'status') return { url: env.DATABASE_URL };

  const shadowTarget = parseTarget(env.SHADOW_DATABASE_URL, 'SHADOW_DATABASE_URL');
  if (shadowTarget.identity !== shadow) throw new Error(`SHADOW_DATABASE_URL must target ${shadow}.`);
  return { url: env.DATABASE_URL, shadowUrl: env.SHADOW_DATABASE_URL };
}

function run(args) {
  const [action] = args;
  if (args.length !== 1 || !['status', 'dev', 'deploy'].includes(action)) {
    throw new Error('Use db:status, db:migrate, or db:deploy without extra arguments.');
  }
  if (action !== 'deploy' && existsSync(localEnv)) loadEnvFile(localEnv);
  const target = selectMigrationTarget(action, process.env);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(?:PG|(?:TEST_|SHADOW_|DEPLOY_)?DATABASE_)/i.test(key)));
  env.DATABASE_URL = target.url;
  if (target.shadowUrl) env.SHADOW_DATABASE_URL = target.shadowUrl;

  const require = createRequire(import.meta.url);
  const manifest = require.resolve('prisma/package.json');
  const prisma = resolve(dirname(manifest), require(manifest).bin.prisma);
  const result = spawnSync(process.execPath, [prisma, 'migrate', action, '--config', config], {
    cwd: apiRoot, env, stdio: 'inherit',
  });
  if (result.error || result.status === null) throw new Error('Prisma migration command could not complete.');
  return result.status;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    // Never print arbitrary environment-loader or filesystem error details.
    console.error(error.code ? 'Could not load the migration configuration.' : error.message);
    process.exitCode = 1;
  }
}
