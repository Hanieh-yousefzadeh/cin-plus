import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApiDocument } from '../src/openapi.ts';
import { createPlanInput, updatePlanInput, validateDiscount } from '../src/subscription-plans/input.ts';

const valid = { name: ' طرح پایه ', term: 'one_month', priceToman: '00001', isActive: false };
const max = '9223372036854775807';
const invalid = { status: 400 };

test('subscription plan inputs preserve exact prices and explicit status', () => {
  assert.deepEqual(createPlanInput(valid), {
    name: 'طرح پایه', term: 'one_month', price_toman: 1n, is_active: false,
  });
  assert.deepEqual(updatePlanInput({ priceToman: max }), { price_toman: BigInt(max) });
  assert.deepEqual(updatePlanInput({ isActive: true }), { is_active: true });
  for (const priceToman of ['', '0', '000', '-1', '1.0', '+1', '1e2', '1\n', ' 1', '۱', '9223372036854775808', '9'.repeat(200), 100, null]) {
    assert.throws(() => createPlanInput({ ...valid, priceToman }), invalid);
    assert.throws(() => updatePlanInput({ priceToman }), invalid);
  }
});

test('subscription plan inputs reject unknown fields, invalid values and missing creation fields', () => {
  for (const key of Object.keys(valid)) {
    const { [key]: _removed, ...partial } = valid;
    assert.throws(() => createPlanInput(partial), invalid);
  }
  for (const input of [null, [], {}, { extra: true }, { name: '' }, { name: '  ' },
    { name: 'a'.repeat(251) }, { name: 'a\nb' }, { term: '30_days' }, { isActive: 'false' }]) {
    assert.throws(() => updatePlanInput(input), invalid);
  }
  assert.throws(() => createPlanInput({ ...valid, extra: true }), invalid);
});

test('plan details preserve feature order and enforce the discounted price boundaries', () => {
  const features = ['کیفیت پخش تا 4K', 'تماشای آنلاین'];
  assert.deepEqual(createPlanInput({ ...valid, priceToman: '350000', discountPriceToman: '300000', features, badge: 'پلن ویژه' }), {
    name: 'طرح پایه', term: 'one_month', price_toman: 350000n, is_active: false,
    discount_price_toman: 300000n, features, badge: 'پلن ویژه',
  });
  assert.deepEqual(updatePlanInput({ discountPriceToman: null, features: [], badge: null }),
    { discount_price_toman: null, features: [], badge: null });
  for (const discountPriceToman of ['0', '350000', '350001', '']) {
    assert.throws(() => createPlanInput({ ...valid, priceToman: '350000', discountPriceToman }), invalid);
  }
  assert.throws(() => validateDiscount(300000n, 310000n), invalid);
  assert.throws(() => updatePlanInput({ features: ['\n'] }), invalid);
  assert.throws(() => updatePlanInput({ features: Array(13).fill('تماشای آنلاین') }), invalid);
});

test('OpenAPI documents admin-only subscription plans and bigint strings', () => {
  const { get, post } = openApiDocument.paths['/admin/subscription-plans'];
  const { patch } = openApiDocument.paths['/admin/subscription-plans/{id}'];
  const remove = openApiDocument.paths['/admin/subscription-plans/{id}'].delete;
  for (const operation of [get, post, patch, remove]) {
    assert.deepEqual(operation.security, [{ adminBearer: [] }]);
    assert.ok(operation.responses['401']);
  }
  const createBody = post.requestBody.content['application/json'].schema;
  const patchBody = patch.requestBody.content['application/json'].schema;
  assert.deepEqual(createBody.required, ['name', 'term', 'priceToman', 'isActive']);
  assert.deepEqual(createBody.properties.term.enum, ['one_month', 'three_months', 'one_year']);
  assert.equal(createBody.properties.priceToman.type, 'string');
  const pattern = new RegExp(createBody.properties.priceToman.pattern);
  assert.ok(pattern.test(max));
  assert.ok(!pattern.test('00'));
  assert.ok(!pattern.test('1\n'));
  assert.equal(patchBody.minProperties, 1);
  assert.equal(patchBody.additionalProperties, false);
  assert.equal(patch.parameters[0].schema.format, 'uuid');
  assert.ok(patch.responses['404']);
  assert.equal(post.responses['201'].content['application/json'].schema.properties.priceToman.type, 'string');
  assert.equal(patchBody.properties.discountPriceToman.nullable, true);
  assert.deepEqual(createBody.properties.icon.enum, ['crown_outline', 'crown_filled', 'diamond', null]);
  assert.ok(remove.responses['204']);
  assert.ok(remove.responses['404']);
  assert.ok(remove.responses['409']);
});

test('subscription plan icons accept only existing artwork or the duration default', () => {
  assert.equal(createPlanInput({ ...valid, icon: 'crown_outline' }).icon, 'crown_outline');
  assert.deepEqual(updatePlanInput({ icon: 'crown_filled' }), { icon: 'crown_filled' });
  assert.deepEqual(updatePlanInput({ icon: null }), { icon: null });
  assert.throws(() => updatePlanInput({ icon: '<svg/>' }), invalid);
});

test('plan icon uploads accept bounded, validated SVG bytes', () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#222"/></svg>');
  const iconSvg = svg.toString('base64');
  assert.deepEqual(Buffer.from(createPlanInput({ ...valid, iconSvg }).icon_svg), svg);
  assert.deepEqual(Buffer.from(updatePlanInput({ iconSvg }).icon_svg), svg);
  assert.ok(!Object.hasOwn(updatePlanInput({ name: 'پلن' }), 'icon_svg'));
  for (const invalidSvg of ['', iconSvg + '\n', 'data:image/svg+xml;base64,' + iconSvg,
    Buffer.from('not SVG').toString('base64'), Buffer.alloc(16385, ' ').toString('base64')]) {
    assert.throws(() => updatePlanInput({ iconSvg: invalidSvg }), invalid);
  }
});
