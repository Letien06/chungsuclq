const assert = require('node:assert/strict');
const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { after, before, test } = require('node:test');
const express = require('express');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');

const projectId = 'demo-chungsuclq';
const secret = randomBytes(32).toString('hex');
const accountNumber = '1234508421';
const adminEmail = 'owner@example.test';
let firebase;
let db;
let server;
let base;
let customer;
let admin;

async function createUser(email) {
  const password = randomUUID();
  const user = await getAuth().createUser({ email, password, emailVerified: true });
  const authUrl = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator`;
  const response = await fetch(authUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  assert.equal(response.status, 200);
  return { uid: user.uid, token: (await response.json()).idToken };
}

before(async () => {
  for (const key of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST']) {
    assert.match(process.env[key] || '', /^127\.0\.0\.1:\d+$|^localhost:\d+$/, `Run this suite with a local ${key}.`);
  }
  Object.assign(process.env, {
    SEPAY_CHECKOUT_MODE: 'public',
    SEPAY_ACCOUNT_NUMBER: accountNumber,
    SEPAY_ACCOUNT_NAME: 'TAI KHOAN GIA LAP',
    SEPAY_WEBHOOK_SECRET: secret,
    ADMIN_GOOGLE_EMAILS: adminEmail,
  });

  firebase = initializeApp({ projectId });
  db = getFirestore();
  await db.collection('settings').doc('packages').set({
    tickets: { name: '38 VÉ NHẢY LẺ', price: 5000, totalBi: 38, accRequired: 1, biPerAcc: 38 },
    chest: { name: 'RƯƠNG SKIN SS', price: 15000, totalBi: 190, accRequired: 5, biPerAcc: 38 },
  });
  [customer, admin] = await Promise.all([createUser('customer@example.test'), createUser(adminEmail)]);
  await db.collection('user_balances').doc(customer.uid).set({ balance: 20000 });

  const app = express();
  app.use('/api/payments', require('../src/routes/payments'));
  app.use(express.json());
  app.use('/api/orders', require('../src/routes/orders'));
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (db) await db.terminate();
  if (firebase) await deleteApp(firebase);
});

async function request(path, { user, body, headers } = {}) {
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(user && { Authorization: `Bearer ${user.token}` }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...headers,
    },
    ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  return { status: response.status, data: await response.json() };
}

function payOrder(input = {}, user = customer) {
  return request('/orders/sepay', {
    user,
    body: { chungSucCode: 'Hello12345', packageId: 'tickets', clientRequestId: randomUUID(), ...input },
  });
}

function orderStatus(id, user = customer) {
  return request(`/orders/${id}`, { user });
}

function transfer({ id, order, ...fields }) {
  return {
    id,
    gateway: 'MBBank',
    accountNumber,
    code: null,
    content: order?.payment.code || 'Chuyển khoản tiếng Việt',
    transferAmount: order?.amount ?? 5000,
    transferType: 'in',
    referenceCode: `TEST-${id}`,
    ...fields,
  };
}

function webhook(payload, { key = secret, timestamp = Math.floor(Date.now() / 1000) } = {}) {
  // Whitespace and Unicode are part of the signed bytes.
  const body = JSON.stringify(payload, null, 2) + '\n';
  const signature = createHmac('sha256', key).update(`${timestamp}.${body}`).digest('hex');
  return request('/payments/sepay/webhook', {
    body,
    headers: { 'X-SePay-Timestamp': String(timestamp), 'X-SePay-Signature': `sha256=${signature}` },
  });
}

test('only signed-in customers can order, and rollout mode gates new checkouts', async () => {
  assert.equal((await request('/orders/sepay', { body: {} })).status, 401);
  process.env.SEPAY_CHECKOUT_MODE = 'admin';
  try {
    assert.deepEqual((await request('/payments/config', { user: customer })).data, { enabled: false });
    assert.deepEqual((await request('/payments/config', { user: admin })).data, { enabled: true });
    assert.equal((await payOrder()).status, 503);
  } finally {
    process.env.SEPAY_CHECKOUT_MODE = 'public';
  }
  assert.equal((await request('/payments/transactions', { user: customer })).status, 403);
});

test('the signed dashboard connection test is acknowledged without a receipt', async () => {
  const result = await webhook(transfer({ id: 0 }));
  assert.equal(result.status, 201);
  assert.deepEqual(result.data, { success: true, status: 'test_received' });
  assert.equal((await db.collection('payment_transactions').doc('sepay_0').get()).exists, false);
});

test('real catalogue price, same checkout on retry and one record for duplicate notifications', async () => {
  const input = { quantity: 2, amount: 1, clientRequestId: randomUUID() };
  const attempts = await Promise.all([payOrder(input), payOrder(input)]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 201]);
  assert.equal(attempts[0].data.orderId, attempts[1].data.orderId);
  const order = attempts[0].data;
  assert.equal(order.amount, 10000);
  assert.equal(order.biTarget, 76);
  assert.match(order.payment.code, /^CSLQ[A-F0-9]{20}$/);
  const qr = new URL(order.payment.qrUrl);
  assert.equal(qr.searchParams.get('amount'), '10000');
  assert.equal(qr.searchParams.get('addInfo'), order.payment.code);
  assert.equal(order.status, 'awaiting_payment');
  assert.equal(order.paymentStatus, 'unpaid');
  const { processOrder } = require('../src/services/orderProcessor');
  assert.equal((await processOrder(order.orderId)).success, false);

  const fiscal = transfer({ id: 10001, order, content: `Ngân hàng • ${order.payment.code}` });
  assert.equal((await webhook(fiscal, { key: randomBytes(32).toString('hex') })).status, 401);
  assert.equal((await webhook(fiscal, { timestamp: Math.floor(Date.now() / 1000) - 400 })).status, 401);
  assert.equal((await orderStatus(order.orderId)).data.paymentStatus, 'unpaid');
  assert.equal((await db.collection('payment_transactions').doc('sepay_10001').get()).exists, false);

  const first = await webhook(fiscal);
  assert.equal(first.status, 201);
  assert.deepEqual(first.data, { success: true, duplicate: false, status: 'matched' });
  const replay = await webhook(fiscal);
  assert.equal(replay.status, 201);
  assert.equal(replay.data.duplicate, true);
  const paid = (await orderStatus(order.orderId)).data;
  assert.equal(paid.status, 'queued');
  assert.equal(paid.paymentStatus, 'paid');
  assert.ok(paid.paidAt);
  const wallet = await db.collection('user_balances').doc(customer.uid).get();
  assert.equal(wallet.data().balance, 20000);
  const receipts = (await request('/payments/transactions', { user: admin })).data.transactions;
  assert.equal(receipts.filter(receipt => receipt.transactionId === fiscal.id).length, 1);
  assert.equal(receipts.find(receipt => receipt.transactionId === fiscal.id).amount, 10000);
});

test('wrong amount, unknown code and wrong account remain in Admin for reconciliation', async () => {
  const { data: order } = await payOrder({ packageId: 'chest' });
  const wrongAccount = await webhook(transfer({ id: 10002, order, accountNumber: '0000008421' }));
  assert.equal(wrongAccount.data.status, 'pending_review');
  assert.equal((await orderStatus(order.orderId)).data.paymentStatus, 'unpaid');
  const badAmounts = [
    await webhook(transfer({ id: 10003, order, transferAmount: 4000 })),
    await webhook(transfer({ id: 10004, order, transferAmount: 16000 })),
  ];
  assert.ok(badAmounts.every(result => result.data.status === 'pending_review'));
  const waiting = (await orderStatus(order.orderId)).data;
  assert.equal(waiting.status, 'awaiting_payment');
  assert.equal(waiting.paymentStatus, 'pending_review');
  assert.equal((await webhook(transfer({ id: 10005 }))).data.status, 'pending_review');
  assert.equal((await webhook(transfer({ id: 10008, content: 'CSLQ00000000000000000000' }))).data.status, 'pending_review');
  const { data } = await request('/payments/transactions', { user: admin });
  const reasons = Object.fromEntries(data.transactions.map(({ transactionId, reason }) => [transactionId, reason]));
  assert.equal(reasons[10002], 'wrong_recipient');
  assert.equal(reasons[10003], 'amount_mismatch');
  assert.equal(reasons[10004], 'amount_mismatch');
  assert.equal(reasons[10005], 'missing_or_ambiguous_code');
  assert.equal(reasons[10008], 'order_not_found');
});

test('one transfer releases every invite code in the bulk order atomically', async () => {
  const codes = ['Demo123456', 'Other12345'];
  const { status, data: order } = await payOrder({ chungSucCodes: codes });
  assert.equal(status, 201);
  assert.equal(order.amount, 10000);
  assert.deepEqual(order.chungSucCodes, codes);
  const jobs = () => db.collection('orders').where('checkoutId', '==', order.orderId).get();
  assert.equal((await jobs()).size, 0);

  // The merchant can pause new checkouts while waiting transfers still clear.
  process.env.SEPAY_CHECKOUT_MODE = 'off';
  try {
    const incoming = transfer({ id: 10006, order });
    const results = await Promise.all([webhook(incoming), webhook(incoming)]);
    assert.ok(results.every(result => result.status === 201));
    assert.equal(results.filter(result => result.data.duplicate).length, 1);
  } finally {
    process.env.SEPAY_CHECKOUT_MODE = 'public';
  }

  assert.equal((await orderStatus(order.orderId)).data.status, 'submitted');
  const docs = (await jobs()).docs.map(doc => doc.data());
  assert.equal(docs.length, 2);
  assert.deepEqual(docs.map(job => [job.chungSucCode, job.status, job.amount]), codes.map(code => [code, 'queued', 5000]));
  assert.equal((await webhook(transfer({ id: 10007, order }))).data.status, 'pending_review');
  assert.equal((await jobs()).size, 2);
});

test('wallet orders retain the existing balance and fulfillment flow', async () => {
  const result = await request('/orders', {
    user: customer,
    body: { chungSucCode: 'Hello12345', packageId: 'tickets', quantity: 2 },
  });
  assert.equal(result.status, 201);
  assert.equal(result.data.balanceAfter, 10000);
  assert.equal(result.data.paymentMethod, 'balance');
  assert.equal(result.data.status, 'queued');
  assert.equal(result.data.payment, null);
});
