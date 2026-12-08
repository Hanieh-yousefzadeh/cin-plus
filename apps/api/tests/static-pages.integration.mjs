import assert from 'node:assert/strict';
import { test } from 'node:test';
import { siteFixture } from './fixtures/site-content.mjs';

test('Static pages and contact settings on isolated PostgreSQL', { timeout: 30000 }, async t => {
  const { db, admin, user, expired, call, queuedWrite } = await siteFixture(t, async db => {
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
});
