import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApiDocument } from '../dist/openapi.js';
import { profileUpdates } from '../dist/user-profile/input.js';

const cutoff = new Date('2026-03-20T21:00:00Z');

test('profile input normalizes names and distinguishes null from omitted fields', () => {
  assert.deepEqual(profileUpdates({ firstName: '  لیلا  ', lastName: 'فرهادی‌نیا' }),
    { first_name: 'لیلا', last_name: 'فرهادی‌نیا' });
  assert.deepEqual(profileUpdates({ firstName: ' Cafe\u0301 ' }), { first_name: 'Café' });
  assert.deepEqual(profileUpdates({ lastName: null, birthDate: null, gender: null }),
    { last_name: null, birth_date: null, gender: null });
  for (const input of [
    {}, [], null, { firstName: '   ' }, { firstName: 'a\nb' }, { lastName: 2 }, { lastName: 'ی'.repeat(101) },
    { account_id: 'another-account' }, { registered_email_key: 'other@example.test' }, { password: 'secret' },
    { firstName: 'valid', extra: true }, { gender: 3 }, { gender: {} }, { gender: 'non-empty' },
  ]) {
    assert.equal(profileUpdates(input, cutoff), undefined);
  }
});

test('date of birth is a real Gregorian date and cannot be after today in Tehran', () => {
  assert.deepEqual(profileUpdates({ birthDate: '2000-02-29' }, cutoff),
    { birth_date: new Date('2000-02-29T00:00:00Z') });
  assert.deepEqual(profileUpdates({ birthDate: '2026-03-21' }, cutoff),
    { birth_date: new Date('2026-03-21T00:00:00Z') });
  for (const date of ['2026-03-22', '1900-02-29', '2001-04-31', '0000-01-01', '2026-03-00', '2000-2-29', '2000-02-29T12:00:00Z']) {
    assert.equal(profileUpdates({ birthDate: date }, cutoff), undefined);
  }
});

test('profile OpenAPI declares user-only authorization and a closed PATCH schema', () => {
  const { get, patch } = openApiDocument.paths['/me/profile'];
  for (const operation of [get, patch]) assert.deepEqual(operation.security, [{ userBearer: [] }]);
  const body = patch.requestBody.content['application/json'].schema;
  assert.equal(body.additionalProperties, false);
  assert.deepEqual(Object.keys(body.properties).sort(), ['birthDate', 'firstName', 'gender', 'lastName']);
  assert.equal(body.properties.birthDate.format, 'date');
  assert.deepEqual(body.properties.gender.enum, [null]);
});
