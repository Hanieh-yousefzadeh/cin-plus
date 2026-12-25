import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { validatedSvg } from '../../api/src/static-pages/about-assets.ts';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('accepts inert SVG bytes unchanged and rejects active and external content', () => {
  const valid = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3" viewBox="0 0 4 3">\r\n<rect fill="#222222" width="4" height="3"/>\r\n</svg>\n';
  assert.equal(Buffer.from(validatedSvg(Buffer.from(valid))).toString(), valid);
  for (const bad of [valid.replace('<rect', '<rect onload="x"'), valid.replace('#222222', 'url(https://example.test/a)'),
    valid.replace('<rect', '<foreignObject'), '<!DOCTYPE svg>' + valid]) {
    assert.throws(() => validatedSvg(Buffer.from(bad)), { status: 400 });
  }
});

test('public About page follows saved section order and displays only available assets', async () => {
  const jsx = (type, props, key) => ({ type, props, key });
  const imports = { 'react/jsx-runtime': { jsx, jsxs: jsx }, 'next/image': { default: 'Image' }, '@iconify/react': { Icon: 'Icon' } };
  const exports = {};
  const code = ts.transpileModule(await read('features/about/about-page.tsx'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(code, { exports, require: name => imports[name] });
  const page = exports.AboutPage({ data: { body: 'Legacy', assets: ['banner'],
    content: { order: ['features', 'banner', 'introduction'], introduction: { heading: 'Intro', body: '' },
      features: { heading: 'Features', items: [] } } } });
  assert.equal(page.props.children.map(item => item.key).join(','), 'features,banner,introduction');
  const banner = page.props.children[1];
  assert.equal(banner.type(banner.props).props.src, '/api/about/assets/banner');
  assert.equal(page.props.children[2].props.children[0].props.children[1], '');
  assert.equal(exports.AboutPage({ data: { body: '' } }).props.children.props.role, 'status');
  assert.equal(exports.AboutPage({}).props.children.props.role, 'alert');
  assert.match(await read('components/home-footer.tsx'), /href="\/about"/);
});
