import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addTehranDuration, calendarEndUs, timestampFromUs } from '../dist/subscription-periods/calendar.js';

const add = (start, value, unit = 'month') => addTehranDuration(new Date(start), { value, unit }).toISOString();

test('Tehran subscription durations clamp Gregorian month ends and add three months directly', () => {
  assert.equal(add('2026-01-31T11:42:31.456Z', 1), '2026-02-28T11:42:31.456Z');
  assert.equal(add('2024-01-31T11:42:31.456Z', 1), '2024-02-29T11:42:31.456Z');
  assert.equal(add('2026-01-31T11:42:31.456Z', 3), '2026-04-30T11:42:31.456Z');
  assert.equal(add('2024-02-29T11:42:31.456Z', 1, 'year'), '2025-02-28T11:42:31.456Z');
});

test('Tehran durations preserve local time across UTC day and historical offset changes', () => {
  assert.equal(add('2026-01-30T22:45:00.000Z', 1), '2026-02-27T22:45:00.000Z');
  assert.equal(add('2021-02-20T08:30:00.000Z', 3), '2021-05-20T07:30:00.000Z');
  // March 22 at 00:30 did not exist. September 21 at 23:30 occurred twice.
  assert.equal(add('2021-02-21T21:00:00.000Z', 1), '2021-03-21T21:00:00.000Z');
  assert.equal(add('2021-08-21T19:00:00.000Z', 1), '2021-09-21T19:00:00.000Z');
});

test('calendar endpoints and serialization retain PostgreSQL microseconds', () => {
  const start = BigInt(Date.parse('2026-01-31T11:42:31.456Z')) * 1000n + 789n;
  assert.equal(timestampFromUs(calendarEndUs(start, { value: 1, unit: 'month' })), '2026-02-28T11:42:31.456789Z');
  assert.equal(timestampFromUs(-1n), '1969-12-31T23:59:59.999999Z');
});
