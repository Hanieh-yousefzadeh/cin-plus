import { randomBytes, randomUUID } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import { accountEmail } from '../account-input.ts';
import { localRecoveryCaptcha } from './captcha.ts';
import type { RecoveryDelivery } from './service.ts';

const projectRoot = fileURLToPath(new URL('../../../../', import.meta.url));

export function recoveryDeliveryFromEnvironment(env: NodeJS.ProcessEnv, host: string): RecoveryDelivery | undefined {
  const outboxSetting = env.DEV_RECOVERY_OUTBOX_DIR;
  const smtpHost = env.RECOVERY_SMTP_HOST;
  if (outboxSetting === undefined && smtpHost === undefined && !env.RECOVERY_SMTP_FROM
    && !env.RECOVERY_SMTP_USER && !env.RECOVERY_SMTP_PASSWORD && !env.RECOVERY_SMTP_PORT) return;
  const loopback = host === '127.0.0.1' || host === '::1';
  const origin = URL.parse(env.RECOVERY_WEB_ORIGIN ?? (outboxSetting ? 'http://127.0.0.1:3001' : ''));
  if (!origin || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash
    || (origin.protocol !== 'https:' && !(outboxSetting && origin.protocol === 'http:'
      && ['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname)))) {
    throw new Error('Recovery requires a trusted RECOVERY_WEB_ORIGIN.');
  }

  const from = accountEmail(env.RECOVERY_SMTP_FROM);
  let transport: ReturnType<typeof nodemailer.createTransport> | undefined;
  let outbox: string | undefined;
  if (outboxSetting !== undefined) {
    if (env.NODE_ENV !== 'development' || !loopback || smtpHost !== undefined || !isAbsolute(outboxSetting)
      || !['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname)) {
      throw new Error('Development recovery requires a private outbox and a loopback API and web origin.');
    }
    outbox = realpathSync(outboxSetting);
    const repositoryRelative = relative(realpathSync(projectRoot), outbox);
    const info = statSync(outbox);
    if (!info.isDirectory() || (!isAbsolute(repositoryRelative) && repositoryRelative !== '..' && !repositoryRelative.startsWith('..' + sep))
      || (process.platform !== 'win32' && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid?.()))) {
      throw new Error('Development recovery outbox must be private and outside the project.');
    }
  } else {
    const port = Number(env.RECOVERY_SMTP_PORT ?? '587');
    const user = env.RECOVERY_SMTP_USER;
    const pass = env.RECOVERY_SMTP_PASSWORD;
    if (!smtpHost || isIP(smtpHost) || !/^[a-z0-9.-]+$/i.test(smtpHost)
      || !Number.isInteger(port) || port < 1 || port > 65535 || !from || /[<>,;"()\\]/.test(from)
      || Boolean(user) !== Boolean(pass)) {
      throw new Error('Set a valid SMTP hostname, port, sender and, if required, both SMTP credentials.');
    }
    transport = nodemailer.createTransport({
      host: smtpHost, port, secure: port === 465, requireTLS: port !== 465,
      auth: user && pass ? { user, pass } : undefined,
      tls: { minVersion: 'TLSv1.2' },
      logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
      connectionTimeout: 5000, dnsTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000,
    });
  }

  const configuredKey = env.RECOVERY_CODE_KEY;
  if ((!outbox || configuredKey !== undefined) && !/^[0-9a-f]{64}$/i.test(configuredKey ?? '')) {
    throw new Error('Set RECOVERY_CODE_KEY to a locally generated 32-byte hexadecimal secret.');
  }
  const key = configuredKey ? Buffer.from(configuredKey, 'hex') : randomBytes(32);
  const captcha = localRecoveryCaptcha();

  async function send(email: string, subject: string, text: string, signal: AbortSignal) {
    signal.throwIfAborted();
    if (outbox) {
      await writeFile(join(outbox, randomUUID() + '.json'), JSON.stringify({ to: email, subject, text }), {
        encoding: 'utf8', mode: 0o600, flag: 'wx', signal,
      });
      return;
    }
    if (!transport || !from || /[<>,;"()\\]/.test(email)) throw new Error('Invalid SMTP recovery address.');
    const result = await transport.sendMail({
      from: { name: 'CIN+', address: from }, to: { name: '', address: email },
      envelope: { from, to: [email] }, subject, text,
    });
    if (result.accepted.length !== 1 || result.rejected.length) throw new Error('SMTP did not accept the recovery message.');
  }

  return {
    async checkCaptcha(token, signal) {
      const match = /^([a-f0-9-]{36})\.(\d{4})$/i.exec(token);
      return match ? captcha.verifyCaptcha(match[1], match[2], signal) : false;
    },
    async send({ email, token, signal }) {
      const link = new URL('/reset-password', origin);
      link.searchParams.set('token', token);
      await send(email, 'CIN+ password recovery link', link.href, signal);
    },
    codes: {
      ...captcha, key, mode: outbox ? 'outbox' : 'email',
      async send({ email, code, signal }) {
        await send(email, 'CIN+ password recovery code', `Your CIN+ recovery code is ${code}. It expires in five minutes.`, signal);
      },
    },
  };
}
