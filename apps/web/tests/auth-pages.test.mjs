import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('registration explains SMS unavailability and the resend delay', async () => {
  const source = await read('features/auth/registration-form.tsx');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } });
  const exports = {};
  runInNewContext(outputText, { exports, require: () => ({}) });
  assert.match(exports.registrationError(503, 0, false), /سرویس پیامک در دسترس نیست/);
  assert.match(exports.registrationError(429, 60, false), /60/);
  assert.match(exports.registrationError(400, 0, true), /کد تأیید/);
  assert.match(source, /router\.replace\('\/login'\)/);
});

test('login and registration use the shared shell and About feature list', async () => {
  assert.match(await read('features/auth/login-form.tsx'), /router\.replace\('\/profile'\)/);
  assert.match(await read('app/(auth)/layout.tsx'), /h-dvh flex-col overflow-hidden/);
  assert.match(await read('features/auth/auth-shell.tsx'), /<AboutFeatures items=\{items\} mutedIcons compactText loginLayout/);
  assert.match(await read('features/about/about-page.tsx'), /<AboutFeatures items=\{items\}/);
});

test('website layout provides shared chrome while the auth route group stays standalone', async () => {
  const shell = await read('features/auth/auth-shell.tsx');
  assert.doesNotMatch(shell, /HomeHeader|HomeFooter/);
  assert.doesNotMatch(await read('app/layout.tsx'), /HomeHeader|HomeFooter/);
  for (const route of ['login', 'register', 'forgot-password', 'reset-password']) {
    const page = await read(`app/(auth)/${route}/page.tsx`);
    assert.match(page, /<AuthShell/);
    assert.doesNotMatch(page, /HomeHeader|HomeFooter/);
    await assert.rejects(read(`app/${route}/page.tsx`), { code: 'ENOENT' });
  }
  assert.doesNotMatch(await read('app/(auth)/layout.tsx'), /HomeHeader|HomeFooter/);
  assert.match(await read('app/(website)/layout.tsx'), /<HomeHeader \/>[\s\S]*\{children\}[\s\S]*<HomeFooter \/>/);
  for (const route of ['page.tsx', 'profile/page.tsx', 'profile/payment-return/page.tsx', 'movies/loading.tsx', 'series/loading.tsx']) {
    assert.doesNotMatch(await read('app/(website)/' + route), /HomeHeader|HomeFooter/);
  }
  assert.match(shell, /styles\.viewport/);
  const layout = await read('features/auth/auth-standalone.module.css');
  assert.match(layout, /safe-area-inset-top/);
  assert.match(layout, /safe-area-inset-bottom/);
  assert.match(layout, /max-height: 520px/);
});

test('existing recovery route uses the shared OTP and reset forms without putting the reset token in a URL', async () => {
  const source = await read('features/auth/recovery-form.tsx');
  assert.match(source, /request\('challenge', \{\}/);
  assert.match(source, /request\('code',/);
  assert.match(source, /<OtpInput key=\{codeVersion\}/);
  assert.match(source, /codeAction\('resend'\)/);
  assert.match(source, /<ResetForm recoveryCookie/);
  assert.doesNotMatch(source, /result\.token|setToken/);
  const proxy = await read('app/api/viewer/movie-details/[[...path]]/route.ts');
  assert.match(proxy, /result\.cookies\.set\(recoveryCookieName, value/);
  assert.match(proxy, /httpOnly: true, sameSite: 'strict'/);
  assert.doesNotMatch(source, /router\.|reset-password\?token/);
  assert.match(await read('features/auth/reset-form.tsx'), /'ثبت'/);
});
