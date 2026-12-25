import assert from 'node:assert/strict';
import { test } from 'node:test';
import { siteFixture } from './fixtures/site-content.mjs';

test('Static pages and contact settings on isolated PostgreSQL', { timeout: 30000 }, async t => {
  const { db, admin, user, expired, call, queuedWrite, origin } = await siteFixture(t, async db => {
    await db.staticPage.deleteMany({ where: { page_key: { in: ['about', 'contact'] } } });
  });
  const read = key => call('/pages/' + key);
  const update = (key, body, token = admin) => call('/admin/pages/' + key, { method: 'PATCH', body, token });
  const links = [{ label: 'شبکه', url: 'https://social.example/cin' }, { label: 'رسانه', url: 'https://video.example/cin' }];

  await t.test('public defaults, two supported pages and Super Admin-only writes', async () => {
    assert.deepEqual(await read('about'), { status: 200, data: { key: 'about', body: '' } });
    assert.deepEqual(await read('contact'), { status: 200,
      data: { key: 'contact', body: '', phone: null, email: null, address: null, socialLinks: [] } });
    assert.equal((await read('other')).status, 404);
    assert.equal((await update('other', { body: 'no' })).status, 404);
    for (const token of [null, user, expired]) {
      assert.equal((await update('about', { body: 'unauthorized' }, token)).status, 401);
      assert.equal((await update('contact', { phone: '+98 21 1234' }, token)).status, 401);
    }
    assert.equal((await update('about', { body: 'معرفی سین‌پلاس\r\nخط دوم' })).status, 204);
    assert.deepEqual((await read('about')).data, { key: 'about', body: 'معرفی سین‌پلاس\nخط دوم' });
    const about = await db.staticPage.findUniqueOrThrow({ where: { page_key: 'about' } });
    await assert.rejects(db.publicContactSettings.create({ data: { page_id: about.id, page_key: 'contact' } }), { code: 'P2003' });
  });

  await t.test('stores About section order and serves exact SVG bytes with restricted delivery', async () => {
    const content = {
      order: ['features', 'banner', 'introduction'],
      introduction: { heading: 'معرفی', body: 'متن' },
      features: { heading: 'ویژگی‌ها', items: [{ icon: 'devices', title: 'دستگاه‌ها', description: 'موبایل' }] },
    };
    assert.equal((await call('/admin/pages/about')).status, 401);
    assert.equal((await update('about', { content: { ...content, order: ['banner', 'banner', 'features'] } })).status, 400);
    assert.equal((await update('about', { content })).status, 204);
    assert.deepEqual((await call('/admin/pages/about', { token: admin })).data.content, content);
    const svg = '<svg width="3" height="2" viewBox="0 0 3 2" xmlns="http://www.w3.org/2000/svg"><rect width="3" height="2" fill="#222222"/></svg>';
    const upload = (token, body) => fetch(origin + '/admin/pages/about/assets/banner', { method: 'PUT',
      headers: { 'Content-Type': 'image/svg+xml', ...(token && { Authorization: 'Bearer ' + token }) }, body });
    assert.equal((await upload(null, svg)).status, 401);
    assert.equal((await upload(admin, svg.replace('<rect', '<script'))).status, 400);
    assert.equal((await upload(admin, svg)).status, 204);
    const published = await read('about');
    assert.deepEqual(published.data.content, content);
    assert.deepEqual(published.data.assets, ['banner']);
    assert.equal(published.data.body, 'معرفی سین‌پلاس\nخط دوم');
    const asset = await fetch(origin + '/pages/about/assets/banner');
    assert.equal(asset.headers.get('content-type'), 'image/svg+xml');
    assert.match(asset.headers.get('content-security-policy'), /sandbox/);
    assert.equal(await asset.text(), svg);
    assert.equal((await fetch(origin + '/pages/about/assets/features')).status, 404);
  });

  await t.test('persists ordered public contact information and preserves omitted fields', async () => {
    assert.equal((await update('contact', { body: 'ارتباط', phone: '+98 (21) ۱۲۳۴',
      email: 'hello@example.test', address: 'تهران\nایران', socialLinks: links })).status, 204);
    assert.deepEqual((await read('contact')).data, { key: 'contact', body: 'ارتباط', phone: '+98 (21) ۱۲۳۴',
      email: 'hello@example.test', address: 'تهران\nایران', socialLinks: links });
    assert.equal((await update('contact', { address: '  ', email: null })).status, 204);
    assert.deepEqual((await read('contact')).data, { key: 'contact', body: 'ارتباط', phone: '+98 (21) ۱۲۳۴',
      email: null, address: null, socialLinks: links });
  });

  await t.test('rejects unknown fields, invalid contact values and unsafe social links', async () => {
    const before = (await read('contact')).data;
    for (const body of [
      {}, { page_key: 'about' }, { updated_at: null }, { phone: 'call me' }, { email: 'bad email' }, { email: 'name@-example.test' }, { email: 'name@example.test:443' },
      { email: 'name..alias@example.test' }, { address: false },
      { body: null }, { body: 'x'.repeat(20_001) },
      ...['javascript:alert(1)', '//example.test', 'https://name:password@example.test', 'https:///example.test']
        .map(url => ({ socialLinks: [{ label: 'پیوند', url }] })),
      { socialLinks: [{ label: 'پیوند', url: 'https://example.test', id: 'extra' }] },
      { socialLinks: Array(21).fill(links[0]) },
    ]) assert.equal((await update('contact', body)).status, 400, JSON.stringify(body).slice(0, 100));
    assert.equal((await update('about', { phone: '+98 21 1234' })).status, 400);
    assert.deepEqual((await read('contact')).data, before);
  });

  await t.test('revoking a waiting administrator session rejects the contact update', async () => {
    const before = (await read('contact')).data;
    const result = await queuedWrite('/admin/pages/contact', 62717004, 'PATCH', { body: 'تغییر غیرمجاز' }, 'revoke');
    assert.equal(result.status, 401);
    assert.deepEqual((await read('contact')).data, before);
  });

  await t.test('rolls back a failed multi-record write and serializes partial updates', async () => {
    const before = (await read('contact')).data;
    await db.$executeRaw`ALTER TABLE "PublicSocialLink" ADD CONSTRAINT "contact_fixture_fail" CHECK (label <> 'fixture-fail') NOT VALID`;
    try {
      assert.equal((await update('contact', { body: 'تغییر ناموفق', address: 'دیگر',
        socialLinks: [{ label: 'fixture-fail', url: 'https://example.test' }] })).status, 500);
      assert.deepEqual((await read('contact')).data, before);
    } finally { await db.$executeRaw`ALTER TABLE "PublicSocialLink" DROP CONSTRAINT "contact_fixture_fail"`; }

    const results = await Promise.all([
      update('contact', { body: 'متن تازه', email: 'another@example.test' }),
      update('contact', { address: 'نشانی تازه', socialLinks: links.toReversed() }),
    ]);
    assert.deepEqual(results.map(result => result.status), [204, 204]);
    assert.deepEqual((await read('contact')).data, { ...before, body: 'متن تازه', email: 'another@example.test',
      address: 'نشانی تازه', socialLinks: links.toReversed() });
    assert.equal((await update('contact', { socialLinks: [] })).status, 204);
    assert.equal((await update('contact', { socialLinks: [] })).status, 204);
    assert.deepEqual((await read('contact')).data.socialLinks, []);
  });

  await t.test('Contact assets require admin authorization and preserve Contact and About content', async () => {
    const contactBefore = (await read('contact')).data;
    const aboutBefore = (await read('about')).data;
    const svg = '<svg width="3" height="2" viewBox="0 0 3 2" xmlns="http://www.w3.org/2000/svg"><rect width="3" height="2" fill="#222222"/></svg>';
    const upload = (slot, body, token = admin) => fetch(origin + '/admin/pages/contact/assets/' + slot, {
      method: 'PUT', headers: { 'Content-Type': 'image/svg+xml', ...(token && { Authorization: 'Bearer ' + token }) }, body,
    });
    const asset = slot => fetch(origin + '/pages/contact/assets/' + slot);
    assert.equal((await asset('banner')).status, 404);
    assert.equal((await upload('banner', svg, null)).status, 401);
    assert.equal((await upload('introduction', svg)).status, 400);
    assert.equal((await upload('banner', svg.replace('<rect', '<script'))).status, 400);
    for (const slot of ['banner', 'mascot']) {
      assert.equal((await upload(slot, svg)).status, 204);
      const replacement = svg.replace('#222222', '#333333');
      assert.equal((await upload(slot, replacement)).status, 204);
      const response = await asset(slot);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'image/svg+xml');
      assert.match(response.headers.get('content-security-policy'), /sandbox/);
      assert.equal(await response.text(), replacement);
    }
    assert.deepEqual((await read('contact')).data, { ...contactBefore, assets: ['banner', 'mascot'] });
    assert.deepEqual((await read('about')).data, aboutBefore);
  });
});
