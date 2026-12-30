import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

async function loadPanel(name, useState = initial => [initial, () => {}]) {
  const source = await readFile(new URL('../features/profile/' + name + '.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  const jsx = (type, props) => ({ type, props });
  const iconExports = {};
  if (name === 'subscription-panel') {
    const iconSource = await readFile(new URL('../../../shared/subscription-plan-icon.tsx', import.meta.url), 'utf8');
    const icons = ts.transpileModule(iconSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
    runInNewContext(icons.outputText, { exports: iconExports });
  }
  runInNewContext(outputText, { exports, URL, require: name => name === 'react/jsx-runtime' ? { jsx, jsxs: jsx }
    : name === 'react' ? { useEffect() {}, useState, useRef: current => ({ current }),
      createElement: (type, props, ...children) => jsx(type, { ...props, children }) }
    : name.endsWith('/subscription-plan-icon') ? iconExports : {} });
  return exports;
}

function children(node) {
  if (Array.isArray(node)) return node.flatMap(children);
  if (typeof node === 'string') return [node];
  return node?.props ? children(node.props.children) : [];
}

test('plans render the API price and reject mock checkout URLs', async () => {
  const plans = [{ id: 'quarter', name: 'اشتراک سه‌ماهه', term: 'three_months', priceToman: '350000',
    discountPriceToman: '300000', features: ['کیفیت پخش تا 4K', 'تماشای آنلاین'], badge: 'پلن ویژه', icon: 'diamond' }];
  const { SubscriptionPanel, threeMonthPriceToman, checkoutHref } = await loadPanel('subscription-panel',
    initial => [initial ?? plans, () => {}]);
  assert.equal(threeMonthPriceToman, '350000');
  const panel = SubscriptionPanel();
  const text = children(panel).join(' ');
  function iconChoices(node) {
    if (Array.isArray(node)) return node.flatMap(iconChoices);
    if (!node?.props) return [];
    return node.props['data-plan-icon'] ? [node.props['data-plan-icon']] : iconChoices(node.props.children);
  }
  assert.deepEqual(Array.from(iconChoices(panel)), ['diamond']);
  assert.match(text, /پلن ویژه\s+اشتراک سه‌ماهه\s+۳۵۰٬۰۰۰\s+۳۰۰٬۰۰۰\s+تومان/);
  assert.match(text, /کیفیت پخش تا 4K.*تماشای آنلاین/);
  assert.doesNotMatch(text, /اشتراک یک‌ماهه|دسترسی به هزاران فیلم/);
  assert.equal(checkoutHref('https://checkout.cin-plus.test/payment/mock'), null);
  assert.equal(checkoutHref('http://real.example.org/pay'), null);
  assert.equal(checkoutHref('https://real.example.org/pay'), 'https://real.example.org/pay');
});

test('empty plans keep all three purchase buttons visible and omit the empty-plan message', async () => {
  const { SubscriptionPanel } = await loadPanel('subscription-panel', initial => [initial ?? [], () => {}]);
  const text = children(SubscriptionPanel()).join(' ');
  assert.match(text, /اشتراک یک‌ماهه.*اشتراک سه‌ماهه\s+۳۵۰٬۰۰۰\s+تومان.*اشتراک یک‌ساله/);
  assert.equal((text.match(/پیش‌نمایش · فعلاً قابل خرید نیست/g) ?? []).length, 3);
  assert.doesNotMatch(text, /هنوز طرح اشتراک فعالی وجود ندارد/);
  assert.doesNotMatch(text, /کیفیت پخش تا 4K|دوبله و زیرنویس|تماشای آنلاین/);
  assert.equal((text.match(/خرید اشتراک/g) ?? []).length, 3);
});

test('the account panel renders uploaded plan SVGs as images', async () => {
  const iconSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32"/></svg>').toString('base64');
  const plans = [{ id: 'monthly', name: 'اشتراک یک‌ماهه', term: 'one_month', priceToman: '250000', icon: 'crown_outline', iconSvg }];
  const { SubscriptionPanel } = await loadPanel('subscription-panel', initial => [initial ?? plans, () => {}]);
  function imageSource(node) {
    if (Array.isArray(node)) return node.map(imageSource).find(Boolean);
    if (!node?.props) return;
    return node.type === 'img' ? node.props.src : imageSource(node.props.children);
  }
  assert.equal(imageSource(SubscriptionPanel()), 'data:image/svg+xml;base64,' + iconSvg);
});

test('private comments display an unavailable state', async () => {
  const { CommentsPanel } = await loadPanel('comments-panel');
  assert.match(children(CommentsPanel()).join(' '), /تاریخچهٔ دیدگاه‌های حساب در دسترس نیست/);
});

test('each purchase button stays enabled and only shows the gateway notice', async () => {
  let selected;
  let announcement = 0;
  let stateIndex = 0;
  const { SubscriptionPanel } = await loadPanel('subscription-panel', initial =>
    { const index = stateIndex++;
      if (index === 0) return [[
        { id: 'm', name: 'Monthly', term: 'one_month', priceToman: '250000' },
        { id: 'q', name: 'Quarterly', term: 'three_months', priceToman: '350000' },
        { id: 'y', name: 'Annual', term: 'one_year', priceToman: '450000' },
      ], () => {}];
      if (index === 3) return [selected, value => { selected = value; }];
      if (index === 6) return [announcement, update => { announcement = update(announcement); }];
      return [initial, () => {}]; });
  function buttons(node) {
    if (Array.isArray(node)) return node.flatMap(buttons);
    if (!node?.props) return [];
    return node.type === 'button' && 'aria-pressed' in node.props ? [node] : buttons(node.props.children);
  }
  const render = () => { stateIndex = 0; return SubscriptionPanel(); };
  for (const [index, id] of ['m', 'q', 'y'].entries()) {
    const button = buttons(render())[index];
    assert.equal(button.props.disabled, undefined);
    button.props.onClick();
    assert.equal(selected, id);
    assert.match(children(render()).join(' '), /درگاه پرداخت به‌زودی فعال می‌شود 💜/);
  }
  assert.equal(announcement, 3);
});
