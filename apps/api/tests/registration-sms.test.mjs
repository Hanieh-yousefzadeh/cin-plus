import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
  RegistrationSmsConfigurationError, registrationDeliveryFromEnvironment,
} from '../dist/registration/sms.js';

test('fake SMS is opt-in and requires development on loopback', () => {
  assert.equal(registrationDeliveryFromEnvironment({}, '127.0.0.1'), undefined);
  assert.equal(registrationDeliveryFromEnvironment({ NODE_ENV: 'development' }, '127.0.0.1'), undefined);
  for (const NODE_ENV of [undefined, 'test', 'staging', 'production']) {
    assert.throws(() => registrationDeliveryFromEnvironment({ NODE_ENV, DEV_FAKE_SMS: '1' }, '127.0.0.1'),
      RegistrationSmsConfigurationError);
  }
  assert.throws(() => registrationDeliveryFromEnvironment({ NODE_ENV: 'development', DEV_FAKE_SMS: '1' }, '0.0.0.0'),
    RegistrationSmsConfigurationError);
  assert.throws(() => registrationDeliveryFromEnvironment({ NODE_ENV: 'development', DEV_FAKE_SMS: '0' }, '127.0.0.1'),
    RegistrationSmsConfigurationError);
});

test('development sender logs only the code and honors abort and disabled mode', async () => {
  const env = { NODE_ENV: 'development', DEV_FAKE_SMS: '1' };
  const lines = [];
  const delivery = registrationDeliveryFromEnvironment(env, '::1', line => lines.push(line));
  const message = { mobile: 'test recipient', code: '123456', signal: new AbortController().signal };
  assert.equal(delivery.otpKey.length, 32);
  await delivery.sender.send(message);
  assert.deepEqual(lines, ['[DEV SMS] OTP: ' + message.code]);
  await assert.rejects(delivery.sender.send({ ...message, signal: AbortSignal.abort() }), { name: 'AbortError' });
  env.NODE_ENV = 'production';
  await assert.rejects(delivery.sender.send(message), RegistrationSmsConfigurationError);
  assert.equal(lines.length, 1);
});

test('production entry point fails before database or HTTP startup with or without fake SMS opt-in', () => {
  for (const fakeSms of [undefined, '1']) {
    const env = { ...process.env, NODE_ENV: 'production', DATABASE_URL: '', HOST: '127.0.0.1', PORT: '0' };
    delete env.SUBSCRIPTION_PAYMENT_GATEWAY;
    delete env.DEV_FAKE_SMS;
    if (fakeSms) env.DEV_FAKE_SMS = fakeSms;
    const child = spawnSync(process.execPath, ['dist/index.js'], { encoding: 'utf8', timeout: 5000, env });
    assert.equal(child.status, 1);
    assert.equal(child.stdout, '');
    assert.equal(child.stderr.trim(), 'Production startup requires a configured SMS sender.');
  }
});
