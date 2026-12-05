import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { accountIdentifier, validPassword } from '../dist/account-input.js';
import { provisionAdmin } from '../dist/admin-auth/service.js';
import { disconnectDatabase, getDatabase } from '../dist/database.js';

async function readPassword() {
  const muted = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const terminal = createInterface({ input: process.stdin, output: muted, terminal: true, historySize: 0 });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  terminal.once('SIGINT', cancel);
  terminal.once('close', cancel);
  process.once('SIGTERM', cancel);
  try {
    process.stderr.write('Super Admin password (hidden): ');
    return await terminal.question('', { signal: controller.signal });
  } finally {
    process.removeListener('SIGTERM', cancel);
    terminal.close();
    process.stderr.write('\n');
  }
}

async function main() {
  const [usernameArg, emailArg, ...extra] = process.argv.slice(2);
  const username = accountIdentifier(usernameArg);
  const email = accountIdentifier(emailArg);
  if (!process.stdin.isTTY || !username || (emailArg !== undefined && !email) || extra.length) {
    console.error('Usage in an interactive terminal: db:provision-admin <username> [email]');
    process.exitCode = 1;
    return;
  }

  const password = await readPassword();
  if (!validPassword(password)) {
    console.error('Invalid Super Admin password input.');
    process.exitCode = 1;
    return;
  }

  const db = getDatabase();
  try {
    const created = await provisionAdmin(db, username, email, password);
    console.log(created ? 'Super Admin created.' : 'Super Admin already exists.');
  } finally {
    await disconnectDatabase();
  }
}

try {
  await main();
} catch {
  console.error('Super Admin provisioning failed.');
  process.exitCode = 1;
}
