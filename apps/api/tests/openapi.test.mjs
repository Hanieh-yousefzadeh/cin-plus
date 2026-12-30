import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { app } from '../src/app.ts';

let server;
let baseUrl;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server?.listening) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test('OpenAPI describes the response served by GET /health', async () => {
  const document = await fetch(`${baseUrl}/openapi.json`);
  assert.equal(document.status, 200);
  assert.match(document.headers.get('content-type') ?? '', /^application\/json\b/);

  const spec = await document.json();
  assert.equal(spec.openapi, '3.0.3');
  assert.equal(spec.info.title, 'CIN+ API');

  const health = await fetch(`${baseUrl}/health`);
  const documentedResponse = spec.paths['/health'].get.responses[health.status];
  const documentedBody = documentedResponse.content['application/json'];
  assert.match(health.headers.get('content-type') ?? '', /^application\/json\b/);
  assert.deepEqual(await health.json(), documentedBody.example);
  assert.deepEqual(documentedBody.schema.required, ['status']);
  assert.deepEqual(documentedBody.schema.properties.status.enum, ['ok']);
});

test('Swagger UI serves its page, local assets, and OpenAPI URL', async () => {
  const page = await fetch(`${baseUrl}/docs/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type') ?? '', /^text\/html\b/);
  assert.match(await page.text(), /id="swagger-ui"/);

  const init = await fetch(`${baseUrl}/docs/swagger-ui-init.js`);
  assert.equal(init.status, 200);
  assert.match(await init.text(), /"url":\s*"\/openapi\.json"/);

  for (const asset of ['swagger-ui.css', 'swagger-ui-bundle.js', 'swagger-ui-standalone-preset.js']) {
    const response = await fetch(`${baseUrl}/docs/${asset}`);
    assert.equal(response.status, 200, asset);
    assert.ok((await response.arrayBuffer()).byteLength > 0, asset);
  }
});

test('OpenAPI separates private image and admin operations from public catalog and checkout reads', async () => {
  const spec = await (await fetch(baseUrl + '/openapi.json')).json();
  const paths = spec.paths;
  for (const method of ['get', 'put', 'delete']) {
    assert.deepEqual(paths['/me/profile/image'][method].security, [{ userBearer: [] }]);
  }
  assert.deepEqual(paths['/admin/catalog/items/{id}/trailer-file'].put.security, [{ adminBearer: [] }]);
  assert.deepEqual(paths['/admin/users'].get.security, [{ adminBearer: [] }]);
  const trailer = paths['/catalog/items/{id}/trailer'].get;
  assert.deepEqual(trailer.security, []);
  assert.equal(trailer.responses['206'].content['video/mp4'].schema.format, 'binary');
  assert.deepEqual(paths['/me/subscription-orders/{orderId}/cancel'].post.security, [{ userBearer: [] }]);
  const plans = paths['/subscription-plans'].get;
  assert.deepEqual(plans.security, []);
  const fields = plans.responses['200'].content['application/json'].schema.items.properties;
  assert.equal(fields.priceToman.type, 'string');
  assert.equal(fields.discountPriceToman.type, 'string');
  assert.equal(fields.features.items.type, 'string');
  assert.equal(fields.badge.type, 'string');
});
