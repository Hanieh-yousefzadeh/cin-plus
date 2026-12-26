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
  runInNewContext(outputText, { exports, URL, require: name => name === 'react/jsx-runtime' ? { jsx, jsxs: jsx }
    : name === 'react' ? { useEffect() {}, useState, useRef: current => ({ current }) } : {} });
  return exports;
}

function children(node) {
  if (Array.isArray(node)) return node.flatMap(children);
  if (typeof node === 'string') return [node];
  return node?.props ? children(node.props.children) : [];
}

test('plans render the API price and reject mock checkout URLs', async () => {
  const plans = [{ id: 'quarter', name: 'اشتراک سه‌ماهه', term: 'three_months', priceToman: '350000' }];
  const { SubscriptionPanel, threeMonthPriceToman, checkoutHref } = await loadPanel('subscription-panel',
    initial => [initial ?? plans, () => {}]);
  assert.equal(threeMonthPriceToman, '350000');
  const text = children(SubscriptionPanel()).join(' ');
  assert.match(text, /اشتراک سه‌ماهه\s+۳۵۰٬۰۰۰\s+تومان/);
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
  assert.equal((text.match(/خرید اشتراک/g) ?? []).length, 3);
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
