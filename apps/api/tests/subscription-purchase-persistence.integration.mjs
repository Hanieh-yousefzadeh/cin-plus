import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { disconnectDatabase, getDatabase } from '../dist/database.js';

const start = new Date('2026-01-01T00:00:00Z');
const deadline = new Date('2026-01-01T00:15:00Z');
const february = new Date('2026-02-01T00:00:00Z');
const march = new Date('2026-03-01T00:00:00Z');
const april = new Date('2026-04-01T00:00:00Z');
const maxPrice = 9_223_372_036_854_775_807n;

async function isolatedDatabase(t) {
  const url = URL.parse(process.env.TEST_DATABASE_URL ?? '');
  assert.ok(url && ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === '127.0.0.1'
    && url.port === '55433' && url.username === 'cin_plus_test' && url.pathname === '/cin_plus_test'
    && !url.search && !url.hash);
  const db = getDatabase(url.href);
  t.after(disconnectDatabase);
  const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(identity, { db: 'cin_plus_test', role: 'cin_plus_test' });
  return db;
}

async function isolatedFixture(t, exercise) {
  const db = await isolatedDatabase(t);
  const rollback = new Error('Roll back subscription persistence fixture');
  await assert.rejects(db.$transaction(async tx => {
    await exercise(tx);
    throw rollback;
  }, { timeout: 12000 }), error => error === rollback);
}

async function expectConstraint(tx, operation, state, constraint) {
  await tx.$executeRaw`SAVEPOINT invalid_purchase_row`;
  try {
    await assert.rejects(operation, error => {
      const cause = error.meta?.driverAdapterError?.cause;
      assert.equal(cause?.originalCode, state);
      assert.ok(cause?.originalMessage?.includes(constraint), cause?.originalMessage);
      return true;
    });
  } finally {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT invalid_purchase_row`;
    await tx.$executeRaw`RELEASE SAVEPOINT invalid_purchase_row`;
  }
}

function account(tx) {
  const id = randomUUID();
  return tx.userAccount.create({ data: {
    id, username_key: 'purchase-' + id, mobile_key: id, registered_email_key: id + '@example.test',
    mobile_verified_at: start, password_hash: 'fixture', status: 'active',
  } });
}

function plan(tx) {
  return tx.subscriptionPlan.create({ data: {
    id: randomUUID(), name: 'Fixture plan', term: 'one_month', price_toman: maxPrice, is_active: true,
  } });
}

function order(tx, user, subscriptionPlan) {
  return tx.subscriptionOrder.create({ data: {
    id: randomUUID(), user_id: user.id, plan_id: subscriptionPlan.id, status: 'pending',
    plan_name_snapshot: subscriptionPlan.name, term_snapshot: subscriptionPlan.term,
    amount_snapshot: subscriptionPlan.price_toman, unit_snapshot: 'toman',
    created_at: start, payment_start_deadline: deadline,
  } });
}

function attempt(tx, purchase, status = 'confirmed') {
  return tx.paymentAttempt.create({ data: {
    id: randomUUID(), order_id: purchase.id, status, started_at: start,
    provider: 'fixture', merchant_scope: 'fixture', gateway_ref: randomUUID(),
    ...(status === 'confirmed' ? { verified_at: start, verified_amount: maxPrice, verified_unit: 'toman' } : {}),
  } });
}

function receipt(tx, funding, fields = {}) {
  return tx.paymentReceipt.create({ data: {
    id: randomUUID(), order_id: funding.order_id, attempt_id: funding.id, provider: funding.provider,
    merchant_scope: funding.merchant_scope, receipt_ref: randomUUID(), amount: maxPrice,
    unit: 'toman', verified_at: start, delivery_state: 'support_review', hold_reason: 'other_review', ...fields,
  } });
}

function selectFunding(tx, purchase, funding, proof, status = 'pending') {
  return tx.subscriptionOrder.update({ where: { id: purchase.id }, data: {
    selected_attempt_id: funding.id, selected_receipt_id: proof.id, status,
  } });
}

function period(tx, user, position, data = {}) {
  return tx.subscriptionPeriod.create({ data: {
    id: randomUUID(), user_id: user.id, origin: 'manual',
    duration_value: 1, duration_unit: 'month', queue_position: BigInt(position), ...data,
  } });
}

function insertPeriod(tx, user, position, { origin, purchase = null, funding = null, proof = null, from = null, to = null, duration = 1 }) {
  return tx.$executeRaw`
    INSERT INTO "SubscriptionPeriod" (id, user_id, origin, order_id, funding_attempt_id, funding_receipt_id,
      starts_at, ends_at, duration_value, duration_unit, queue_position)
    VALUES (${randomUUID()}::uuid, ${user.id}::uuid, ${origin}::"SubscriptionPeriodOrigin",
      ${purchase}::uuid, ${funding}::uuid, ${proof}::uuid, ${from}::timestamptz, ${to}::timestamptz, ${duration}, 'month', ${BigInt(position)})
  `;
}

test('subscription order snapshots, positive bigint and permanent nonpayability are database invariants', async t => {
  await isolatedFixture(t, async tx => {
    const user = await account(tx);
    const subscriptionPlan = await plan(tx);
    const purchase = await order(tx, user, subscriptionPlan);
    const another = await order(tx, user, subscriptionPlan);
    assert.equal(another.status, 'pending');
    assert.equal(purchase.amount_snapshot, maxPrice);
    assert.equal(purchase.payment_start_deadline.toISOString(), deadline.toISOString());
    assert.equal(await tx.subscriptionPeriod.count({ where: { user_id: user.id } }), 0);

    const insertOrder = (owner, planId, amount, unit, due) => tx.$executeRaw`
      INSERT INTO "SubscriptionOrder" (id, user_id, plan_id, plan_name_snapshot, term_snapshot,
        amount_snapshot, unit_snapshot, status, created_at, payment_start_deadline)
      VALUES (${randomUUID()}::uuid, ${owner}::uuid, ${planId}::uuid, 'fixture', 'one_month',
        ${amount}, ${unit}, 'pending', ${start}::timestamptz, ${due}::timestamptz)
    `;
    for (const invalid of [0n, -1n]) {
      await expectConstraint(tx, () => insertOrder(user.id, subscriptionPlan.id, invalid, 'toman', deadline),
        '23514', 'SubscriptionOrder_amount_snapshot_check');
    }
    await expectConstraint(tx, () => insertOrder(user.id, subscriptionPlan.id, 1n, 'rial', deadline),
      '23514', 'SubscriptionOrder_unit_snapshot_check');
    await expectConstraint(tx, () => insertOrder(user.id, subscriptionPlan.id, 1n, 'toman', start),
      '23514', 'SubscriptionOrder_payment_start_deadline_check');
    await expectConstraint(tx, () => insertOrder(randomUUID(), subscriptionPlan.id, 1n, 'toman', deadline),
      '23503', 'SubscriptionOrder_user_id_fkey');
    await expectConstraint(tx, () => insertOrder(user.id, randomUUID(), 1n, 'toman', deadline),
      '23503', 'SubscriptionOrder_plan_id_fkey');

    await tx.subscriptionPlan.update({ where: { id: subscriptionPlan.id }, data: { price_toman: 1n } });
    await expectConstraint(tx, () => tx.$executeRaw`
      UPDATE "SubscriptionOrder" SET amount_snapshot = 1 WHERE id = ${purchase.id}::uuid
    `, '23514', 'Subscription order snapshots cannot change');
    await expectConstraint(tx, () => tx.$executeRaw`
      UPDATE "SubscriptionOrder" SET nonpayable_at = ${start}::timestamptz WHERE id = ${purchase.id}::uuid
    `, '23514', 'SubscriptionOrder_nonpayable_pair_check');
    await expectConstraint(tx, () => tx.$executeRaw`
      UPDATE "SubscriptionOrder" SET nonpayable_reason = 'account_blocked' WHERE id = ${purchase.id}::uuid
    `, '23514', 'SubscriptionOrder_nonpayable_pair_check');
    await tx.subscriptionOrder.update({ where: { id: purchase.id }, data: {
      nonpayable_at: start, nonpayable_reason: 'account_blocked',
    } });
    await expectConstraint(tx, () => tx.$executeRaw`
      UPDATE "SubscriptionOrder" SET nonpayable_reason = 'plan_deactivated' WHERE id = ${purchase.id}::uuid
    `, '23514', 'First subscription order nonpayability cannot change');
    await expectConstraint(tx, () => tx.$executeRaw`
      UPDATE "SubscriptionOrder" SET nonpayable_at = NULL, nonpayable_reason = NULL WHERE id = ${purchase.id}::uuid
    `, '23514', 'First subscription order nonpayability cannot change');
    const saved = await tx.subscriptionOrder.findUniqueOrThrow({ where: { id: purchase.id } });
    assert.equal(saved.amount_snapshot, maxPrice);
    assert.equal(saved.nonpayable_reason, 'account_blocked');
  });
});

test('subscription idempotency scope and order reference are enforced', async t => {
  await isolatedFixture(t, async tx => {
    const user = await account(tx);
    const purchase = await order(tx, user, await plan(tx));
    const key = randomUUID();
    const digest = createHash('sha256').update(purchase.plan_id).digest();
    const data = { scope_key: user.id, operation: 'create_order', request_key: key,
      request_digest: digest, status: 'completed', order_id: purchase.id };
    const record = await tx.idempotencyRecord.create({ data: { id: randomUUID(), ...data }, include: { order: true } });
    assert.equal(record.order.id, purchase.id);
    assert.deepEqual(Buffer.from(record.request_digest), digest);
    const insert = (scope, operation, orderId) => tx.$executeRaw`
      INSERT INTO "IdempotencyRecord" (id, scope_key, operation, request_key, request_digest, status, order_id)
      VALUES (${randomUUID()}::uuid, ${scope}, ${operation}, ${key}, ${digest}, 'completed', ${orderId}::uuid)
    `;
    await expectConstraint(tx, () => insert(user.id, 'create_order', purchase.id), '23505',
      'IdempotencyRecord_scope_key_operation_request_key_key');
    await expectConstraint(tx, () => insert(user.id, 'other_operation', randomUUID()), '23503', 'IdempotencyRecord_order_id_fkey');
    assert.equal(await insert(user.id, 'other_operation', purchase.id), 1);
    assert.equal(await insert((await account(tx)).id, 'create_order', null), 1);
  });
});

test('attempts and purchased periods enforce order, owner and selected funding relationships', async t => {
  await isolatedFixture(t, async tx => {
    const user = await account(tx);
    const other = await account(tx);
    const subscriptionPlan = await plan(tx);
    const purchase = await order(tx, user, subscriptionPlan);
    const another = await order(tx, user, subscriptionPlan);
    const funding = await attempt(tx, purchase);
    const historical = await attempt(tx, purchase, 'failed');
    const otherFunding = await attempt(tx, another);
    await attempt(tx, purchase, 'in_progress');
    await attempt(tx, another, 'in_progress');
    const insertAttempt = (orderId, gatewayRef) => tx.$executeRaw`
      INSERT INTO "PaymentAttempt" (id, order_id, provider, merchant_scope, gateway_ref, status, started_at)
      VALUES (${randomUUID()}::uuid, ${orderId}::uuid, 'fixture', 'fixture', ${gatewayRef},
        'in_progress', ${start}::timestamptz)
    `;
    await expectConstraint(tx, () => insertAttempt(purchase.id, null),
      '23505', 'PaymentAttempt_one_unresolved_per_order_key');
    await expectConstraint(tx, () => tx.$executeRaw`
      UPDATE "PaymentAttempt" SET status = 'unknown' WHERE id = ${historical.id}::uuid
    `, '23505', 'PaymentAttempt_one_unresolved_per_order_key');
    await expectConstraint(tx, () => insertAttempt(randomUUID(), null), '23503', 'PaymentAttempt_order_id_fkey');
    await expectConstraint(tx, () => insertAttempt(randomUUID(), funding.gateway_ref), '23505',
      'PaymentAttempt_provider_merchant_scope_gateway_ref_key');
    const proof = await receipt(tx, funding);
    const historicalProof = await receipt(tx, historical);
    const otherProof = await receipt(tx, otherFunding);
    await expectConstraint(tx, () => tx.$executeRaw`
      UPDATE "SubscriptionOrder" SET selected_attempt_id = ${otherFunding.id}::uuid, selected_receipt_id = ${otherProof.id}::uuid
      WHERE id = ${purchase.id}::uuid
    `, '23503', 'SubscriptionOrder_selected_attempt_fkey');
    await selectFunding(tx, purchase, funding, proof);
    await selectFunding(tx, another, otherFunding, otherProof);

    const refs = { origin: 'purchased', purchase: purchase.id, funding: funding.id, proof: proof.id };
    for (const invalid of [
      { ...refs, origin: 'manual' }, { ...refs, purchase: null }, { ...refs, funding: null },
      { ...refs, proof: null }, { ...refs, purchase: null, funding: null, proof: null },
    ]) {
      await expectConstraint(tx, () => insertPeriod(tx, user, 1, invalid), '23514', 'SubscriptionPeriod_origin_references_check');
    }
    await expectConstraint(tx, () => insertPeriod(tx, other, 1, refs), '23503', 'SubscriptionPeriod_order_owner_funding_fkey');
    await expectConstraint(tx, () => insertPeriod(tx, user, 1, { ...refs, funding: historical.id, proof: historicalProof.id }),
      '23503', 'SubscriptionPeriod_order_owner_funding_fkey');

    const granted = await period(tx, user, 1, { origin: 'purchased', order_id: purchase.id, funding_attempt_id: funding.id, funding_receipt_id: proof.id });
    assert.equal(granted.funding_attempt_id, funding.id);
    await expectConstraint(tx, () => insertPeriod(tx, user, 2, { ...refs, funding: historical.id, proof: historicalProof.id }),
      '23505', 'SubscriptionPeriod_order_id_key');
    await expectConstraint(tx, () => insertPeriod(tx, user, 2, { ...refs, purchase: another.id }),
      '23505', 'SubscriptionPeriod_funding_attempt_id_key');
  });
});

test('subscription periods enforce interval shape and deferrable non-overlap on the migrated database', async t => {
  await isolatedFixture(t, async tx => {
    const user = await account(tx);
    const other = await account(tx);
    const first = await period(tx, user, 1, { starts_at: start, ends_at: february });
    const second = await period(tx, user, 2, { starts_at: february, ends_at: march });
    await period(tx, other, 1, { starts_at: start, ends_at: march });
    const paused = await period(tx, other, 2, { first_started_at: start, paused_remaining_us: 37n });
    assert.equal(paused.paused_remaining_us, 37n);
    assert.equal(paused.starts_at, null);
    assert.equal(paused.ends_at, null);

    const manual = { origin: 'manual' };
    await expectConstraint(tx, () => insertPeriod(tx, user, 2, manual), '23505', 'SubscriptionPeriod_user_id_queue_position_key');
    await expectConstraint(tx, () => insertPeriod(tx, { id: randomUUID() }, 3, manual), '23503', 'SubscriptionPeriod_user_id_fkey');
    await expectConstraint(tx, () => insertPeriod(tx, user, 3, { ...manual, duration: 0 }),
      '23514', 'SubscriptionPeriod_duration_positive_check');
    for (const dates of [{ from: start }, { to: february }, { from: start, to: start }, { from: february, to: start }]) {
      await expectConstraint(tx, () => insertPeriod(tx, user, 3, { ...manual, ...dates }),
        '23514', 'SubscriptionPeriod_effective_interval_check');
    }
    await expectConstraint(tx, () => insertPeriod(tx, user, 3, { ...manual, from: start, to: march }),
      '23P01', 'SubscriptionPeriod_no_overlap');

    await tx.$executeRaw`SET CONSTRAINTS "SubscriptionPeriod_no_overlap" DEFERRED`;
    await tx.subscriptionPeriod.update({ where: { id: first.id }, data: { starts_at: february, ends_at: march } });
    await tx.subscriptionPeriod.update({ where: { id: second.id }, data: { starts_at: march, ends_at: april } });
    await tx.$executeRaw`SET CONSTRAINTS "SubscriptionPeriod_no_overlap" IMMEDIATE`;
  });
});

test('an overlapping period aborts the transaction and rolls back the order and idempotency record', async t => {
  const db = await isolatedDatabase(t);
  const owner = randomUUID();
  const planId = randomUUID();
  await assert.rejects(db.$transaction(async tx => {
    // All fixtures belong to the transaction that the exclusion violation must roll back.
    const user = await tx.userAccount.create({ data: {
      id: owner, username_key: 'rollback-' + owner, mobile_key: owner, registered_email_key: owner + '@example.test',
      mobile_verified_at: start, password_hash: 'fixture', status: 'active',
    } });
    const subscriptionPlan = await tx.subscriptionPlan.create({ data: {
      id: planId, name: 'Rollback fixture', term: 'one_month', price_toman: 1n, is_active: true,
    } });
    const purchase = await order(tx, user, subscriptionPlan);
    await tx.idempotencyRecord.create({ data: {
      id: randomUUID(), scope_key: owner, operation: 'create_order', request_key: randomUUID(),
      request_digest: Buffer.from('fixture'), status: 'completed', order_id: purchase.id,
    } });
    await period(tx, user, 1, { starts_at: start, ends_at: february });
    await insertPeriod(tx, user, 2, { origin: 'manual', from: start, to: march });
  }), error => error.meta?.driverAdapterError?.cause?.originalCode === '23P01');
  assert.equal(await db.subscriptionOrder.count({ where: { user_id: owner } }), 0);
  assert.equal(await db.idempotencyRecord.count({ where: { scope_key: owner } }), 0);
  assert.equal(await db.subscriptionPeriod.count({ where: { user_id: owner } }), 0);
  assert.equal(await db.subscriptionPlan.count({ where: { id: planId } }), 0);
});

test('receipts preserve exact verified facts and enforce provider scope, attempt ownership and hold shape', async t => {
  await isolatedFixture(t, async tx => {
    const user = await account(tx);
    const subscriptionPlan = await plan(tx);
    const purchase = await order(tx, user, subscriptionPlan);
    const otherOrder = await order(tx, user, subscriptionPlan);
    const funding = await attempt(tx, purchase);
    const paidAt = new Date(start.getTime() - 1000);
    const proof = await receipt(tx, funding, { gateway_paid_at: paidAt });
    assert.equal(proof.amount, maxPrice);
    assert.deepEqual(proof.gateway_paid_at, paidAt);
    assert.deepEqual(proof.verified_at, start);
    assert.notEqual(proof.receipt_ref, funding.gateway_ref);
    const insert = ({ id = purchase.id, ref = proof.receipt_ref, scope = proof.merchant_scope,
      provider = proof.provider, amount = 1n, unit = 'toman', state = 'support_review', reason = 'queue_full' } = {}) =>
      tx.$executeRaw`
        INSERT INTO "PaymentReceipt" (id, order_id, attempt_id, provider, merchant_scope, receipt_ref,
          amount, unit, verified_at, delivery_state, hold_reason)
        VALUES (${randomUUID()}::uuid, ${id}::uuid, ${funding.id}::uuid, ${provider}, ${scope}, ${ref},
          ${amount}, ${unit}, ${start}::timestamptz, ${state}::"PaymentReceiptDeliveryState", ${reason}::"PaymentReceiptHoldReason")
      `;
    await expectConstraint(tx, () => insert(), '23505', 'PaymentReceipt_provider_merchant_scope_receipt_ref_key');
    assert.equal(await insert({ scope: 'different merchant' }), 1);
    assert.equal(await insert({ provider: 'different provider' }), 1);
    assert.equal(await insert({ ref: randomUUID() }), 1);
    await expectConstraint(tx, () => insert({ id: otherOrder.id, ref: randomUUID() }),
      '23503', 'PaymentReceipt_order_id_attempt_id_fkey');
    for (const data of [{ amount: 0n }, { amount: -1n }, { unit: 'rial' }, { scope: '   ' }]) {
      await expectConstraint(tx, () => insert({ ref: randomUUID(), ...data }), '23514', 'PaymentReceipt_financial_facts_check');
    }
    for (const [state, reason] of [
      ['waiting_for_unblock', null], ['waiting_for_unblock', 'queue_full'],
      ['support_review', null], ['support_review', 'account_blocked'], ['delivered', 'queue_full'],
    ]) {
      await expectConstraint(tx, () => insert({ ref: randomUUID(), state, reason }), '23514', 'PaymentReceipt_delivery_hold_check');
    }
    await expectConstraint(tx, () => tx.$executeRaw`
      UPDATE "PaymentReceipt" SET amount = 1, verified_at = now() WHERE id = ${proof.id}::uuid
    `, '23514', 'Verified payment receipt facts cannot change');
    await expectConstraint(tx, () => tx.$executeRaw`DELETE FROM "PaymentAttempt" WHERE id = ${funding.id}::uuid`,
      '23503', 'PaymentReceipt_order_id_attempt_id_fkey');
  });
});

test('verified reference conflicts are deduplicated without changing or replacing the original receipt', async t => {
  await isolatedFixture(t, async tx => {
    const user = await account(tx);
    const subscriptionPlan = await plan(tx);
    const purchase = await order(tx, user, subscriptionPlan);
    const otherOrder = await order(tx, user, subscriptionPlan);
    const funding = await attempt(tx, purchase);
    const observed = await attempt(tx, otherOrder);
    const original = await receipt(tx, funding);
    const digest = createHash('sha256').update('verified observation fixture').digest();
    await expectConstraint(tx, () => tx.$executeRaw`
      INSERT INTO "PaymentReceipt" (id, order_id, attempt_id, provider, merchant_scope, receipt_ref,
        amount, unit, verified_at, delivery_state)
      VALUES (${randomUUID()}::uuid, ${otherOrder.id}::uuid, ${observed.id}::uuid, ${original.provider},
        ${original.merchant_scope}, ${original.receipt_ref}, 1, 'toman', ${start}::timestamptz, 'delivered')
    `, '23505', 'PaymentReceipt_provider_merchant_scope_receipt_ref_key');
    const record = (orderId = otherOrder.id, existing = original.id, evidence = digest) => tx.$executeRaw`
      INSERT INTO "PaymentReceiptConflict" (id, existing_receipt_id, observed_order_id, observed_attempt_id,
        observed_amount, observed_unit, observed_paid_at, first_verified_at, evidence_digest)
      VALUES (${randomUUID()}::uuid, ${existing}::uuid, ${orderId}::uuid, ${observed.id}::uuid,
        1, 'toman', ${start}::timestamptz, ${deadline}::timestamptz, ${evidence})
    `;
    assert.equal(await record(), 1);
    await expectConstraint(tx, () => record(), '23505', 'PaymentReceiptConflict_evidence_key');
    await expectConstraint(tx, () => record(purchase.id, original.id, Buffer.alloc(32)), '23503', 'PaymentReceiptConflict_observed_attempt_fkey');
    await expectConstraint(tx, () => record(otherOrder.id, randomUUID()), '23503', 'PaymentReceiptConflict_existing_receipt_id_fkey');
    await expectConstraint(tx, () => record(otherOrder.id, original.id, Buffer.alloc(0)), '23514', 'PaymentReceiptConflict_evidence_check');
    const [conflict] = await tx.paymentReceiptConflict.findMany({
      where: { observed_order_id: otherOrder.id, resolved_at: null }, include: { existingReceipt: true },
    });
    assert.equal(conflict.observed_amount, 1n);
    assert.deepEqual(conflict.first_verified_at, deadline);
    assert.deepEqual(conflict.existingReceipt, original);
    await expectConstraint(tx, () => tx.$executeRaw`DELETE FROM "PaymentReceipt" WHERE id = ${original.id}::uuid`,
      '23503', 'PaymentReceiptConflict_existing_receipt_id_fkey');
    await expectConstraint(tx, () => tx.$executeRaw`DELETE FROM "PaymentAttempt" WHERE id = ${observed.id}::uuid`,
      '23503', 'PaymentReceiptConflict_observed_attempt_fkey');
  });
});

test('selected receipts must match the selected attempt and cannot be switched or cleared after delivery', async t => {
  await isolatedFixture(t, async tx => {
    const user = await account(tx);
    const activePlan = await plan(tx);
    const purchase = await order(tx, user, activePlan);
    const otherOrder = await order(tx, user, activePlan);
    const funding = await attempt(tx, purchase);
    const secondAttempt = await attempt(tx, purchase);
    const otherAttempt = await attempt(tx, otherOrder);
    const proof = await receipt(tx, funding, { delivery_state: 'delivered', hold_reason: null });
    const second = await receipt(tx, secondAttempt);
    const extra = await receipt(tx, funding);
    const other = await receipt(tx, otherAttempt);
    const select = (attemptId, receiptId) => tx.$executeRaw`
      UPDATE "SubscriptionOrder" SET selected_attempt_id = ${attemptId}::uuid, selected_receipt_id = ${receiptId}::uuid
      WHERE id = ${purchase.id}::uuid
    `;
    await expectConstraint(tx, () => select(funding.id, null), '23514', 'SubscriptionOrder_selected_funding_pair_check');
    await expectConstraint(tx, () => select(null, proof.id), '23514', 'SubscriptionOrder_selected_funding_pair_check');
    for (const invalid of [second.id, other.id, randomUUID()]) {
      await expectConstraint(tx, () => select(funding.id, invalid), '23503', 'SubscriptionOrder_selected_receipt_fkey');
    }
    await selectFunding(tx, purchase, funding, proof, 'completed');
    await expectConstraint(tx, () => select(funding.id, extra.id), '23514', 'Delivered subscription order funding cannot change');
    await expectConstraint(tx, () => select(secondAttempt.id, second.id), '23514', 'Delivered subscription order funding cannot change');
    await expectConstraint(tx, () => select(null, null), '23514', 'Delivered subscription order funding cannot change');
    const refs = { origin: 'purchased', purchase: purchase.id, funding: funding.id, proof: proof.id };
    await expectConstraint(tx, () => insertPeriod(tx, user, 1, { ...refs, proof: extra.id }),
      '23503', 'SubscriptionPeriod_order_owner_funding_fkey');
    assert.equal(await insertPeriod(tx, user, 1, refs), 1);
    assert.equal(await insertPeriod(tx, user, 2, { origin: 'manual' }), 1);
    await expectConstraint(tx, () => tx.$executeRaw`DELETE FROM "PaymentReceipt" WHERE id = ${proof.id}::uuid`,
      '23503', 'SubscriptionOrder_selected_receipt_fkey');
    await expectConstraint(tx, () => tx.$executeRaw`DELETE FROM "SubscriptionOrder" WHERE id = ${purchase.id}::uuid`,
      '23503', 'PaymentAttempt_order_id_fkey');
  });
});

test('plan deactivation preserves a review marker and upgrades blocked receipts without changing other holds', async t => {
  await isolatedFixture(t, async tx => {
    const user = await account(tx);
    const activePlan = await plan(tx);
    const purchase = await order(tx, user, activePlan);
    const otherOrder = await order(tx, user, await plan(tx));
    const waitingAttempt = await attempt(tx, purchase);
    const running = await attempt(tx, purchase, 'in_progress');
    const unknown = await attempt(tx, await order(tx, user, activePlan), 'unknown');
    const late = await attempt(tx, purchase, 'expired');
    const settled = await attempt(tx, purchase);
    const unrelated = await attempt(tx, otherOrder);
    const waiting = await receipt(tx, waitingAttempt, { delivery_state: 'waiting_for_unblock', hold_reason: 'account_blocked' });
    const existingHold = await receipt(tx, waitingAttempt, { hold_reason: 'queue_full' });
    const delivered = await receipt(tx, settled, { delivery_state: 'delivered', hold_reason: null });
    const otherWaiting = await receipt(tx, unrelated, { delivery_state: 'waiting_for_unblock', hold_reason: 'account_blocked' });

    await tx.subscriptionPlan.update({ where: { id: activePlan.id }, data: { is_active: false } });
    const expected = [waitingAttempt.id, running.id, unknown.id, late.id].sort();
    const marked = () => tx.paymentAttempt.findMany({ where: { plan_review_required_at: { not: null } },
      orderBy: { id: 'asc' }, select: { id: true, plan_review_required_at: true } });
    const first = await marked();
    assert.deepEqual(first.map(row => row.id), expected);
    const state = id => tx.paymentReceipt.findUniqueOrThrow({ where: { id }, select: { delivery_state: true, hold_reason: true } });
    assert.deepEqual(await state(waiting.id), { delivery_state: 'support_review', hold_reason: 'plan_deactivated' });
    assert.deepEqual(await state(existingHold.id), { delivery_state: 'support_review', hold_reason: 'queue_full' });
    assert.deepEqual(await state(delivered.id), { delivery_state: 'delivered', hold_reason: null });
    assert.deepEqual(await state(otherWaiting.id), { delivery_state: 'waiting_for_unblock', hold_reason: 'account_blocked' });

    for (const is_active of [true, false, true]) {
      await tx.subscriptionPlan.update({ where: { id: activePlan.id }, data: { is_active } });
    }
    assert.deepEqual(await marked(), first);
    assert.deepEqual(await state(waiting.id), { delivery_state: 'support_review', hold_reason: 'plan_deactivated' });
    await expectConstraint(tx, () => tx.$executeRaw`
      UPDATE "PaymentAttempt" SET plan_review_required_at = NULL WHERE id = ${running.id}::uuid
    `, '23514', 'Payment attempt plan review marker cannot change');
    assert.equal((await tx.subscriptionOrder.findUniqueOrThrow({ where: { id: purchase.id } })).nonpayable_reason, null);
  });
});
