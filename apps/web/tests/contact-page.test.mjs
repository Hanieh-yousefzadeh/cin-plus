import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

async function load(path, imports) {
  const exports = {};
  const jsx = (type, props) => ({ type, props });
  const code = ts.transpileModule(await read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(code, { exports, URL, AbortSignal, require: name =>
    name === 'react/jsx-runtime' ? { jsx, jsxs: jsx, Fragment: 'fragment' } : imports[name] });
  return exports;
}

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node?.props) return [];
  return [node, ...elements(typeof node.type === 'function' ? node.type(node.props) : node.props.children)];
}

test('Contact renders saved links and artwork with absent fields omitted', async () => {
  const { ContactPage } = await load('features/contact/contact-page.tsx', {
    'next/image': { default: 'Image' }, '../../components/home-icon': { HomeIcon: 'Icon' },
  });
  const empty = { key: 'contact', body: '', email: null, phone: null, address: null, socialLinks: [] };
  const data = { ...empty, assets: ['banner', 'mascot'], body: 'تماس با سین‌پلاس', email: 'contact@example.test', socialLinks: [
    { label: 'تلگرام', url: 'https://t.me/example' }, { label: 'Unsafe', url: 'javascript:alert(1)' },
  ] };
  const nodes = elements(ContactPage({ data }));
  assert.deepEqual(nodes.filter(node => node.type === 'a').map(node => node.props.href),
    ['https://t.me/example', 'mailto:contact@example.test']);
  assert.deepEqual(nodes.filter(node => node.type === 'Image').map(node => node.props.src),
    ['/api/contact/assets/banner', '/api/contact/assets/mascot']);
  assert.equal(elements(ContactPage({ data: empty })).filter(node => node.type === 'Image').length, 0);
  assert.ok(elements(ContactPage({ data: empty })).some(node => node.props.role === 'status'));
  assert.ok(elements(ContactPage({})).some(node => node.props.role === 'alert'));
  assert.match(await read('components/home-footer.tsx'), /href="\/contact"/);
});
