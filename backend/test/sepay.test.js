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
    SEPAY_ORDER_CHECKOUT_MODE: 'public',
    SEPAY_TOPUP_MODE: 'public',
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
  const config = require('../src/config');
  const { requireAdminGoogleUser } = require('../src/middleware/firebaseAuth');
  app.use('/api/admin/modk8', requireAdminGoogleUser(config), require('../src/routes/modk8'));
  app.use('/api/workers/modk8', require('../src/routes/modk8Runner'));
  app.use('/api/admin/orders', requireAdminGoogleUser(config), require('../src/routes/adminOrders'));
  app.use('/api/admin/event-mode', requireAdminGoogleUser(config), require('../src/routes/eventMode'));
  app.use('/api/accounts', requireAdminGoogleUser(config), require('../src/routes/accounts'));
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (db) await db.terminate();
  if (firebase) await deleteApp(firebase);
});

async function request(path, { user, body, headers, method = body === undefined ? 'GET' : 'POST' } = {}) {
  const response = await fetch(base + path, {
    method,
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
  process.env.SEPAY_ORDER_CHECKOUT_MODE = 'admin';
  try {
    assert.equal((await request('/payments/config', { user: customer })).data.enabled, false);
    assert.equal((await request('/payments/config', { user: admin })).data.enabled, true);
    assert.equal((await payOrder()).status, 503);
  } finally {
    process.env.SEPAY_ORDER_CHECKOUT_MODE = 'public';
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
  process.env.SEPAY_ORDER_CHECKOUT_MODE = 'off';
  try {
    const incoming = transfer({ id: 10006, order });
    const results = await Promise.all([webhook(incoming), webhook(incoming)]);
    assert.ok(results.every(result => result.status === 201));
    assert.equal(results.filter(result => result.data.duplicate).length, 1);
  } finally {
    process.env.SEPAY_ORDER_CHECKOUT_MODE = 'public';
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

function requestTopUp(body = {}, user = customer) {
  return request('/payments/topups', {
    user, body: { amount: 5000, clientRequestId: randomUUID(), ...body },
  });
}

const walletBalance = async (user) => (await db.collection('user_balances').doc(user.uid).get()).data()?.balance ?? 0;

test('top-up availability inherits the existing Admin preview and keeps direct checkout off', async () => {
  assert.equal((await request('/payments/topups', { body: {} })).status, 401);
  delete process.env.SEPAY_TOPUP_MODE;
  delete process.env.SEPAY_ORDER_CHECKOUT_MODE;
  process.env.SEPAY_CHECKOUT_MODE = 'admin';
  try {
    const { data } = await request('/payments/config', { user: admin });
    assert.equal(data.enabled, false);
    assert.equal(data.topUp.enabled, true);
    assert.ok(data.topUp.amounts.includes(5000));
    assert.equal((await request('/payments/config', { user: customer })).data.topUp.enabled, false);
    assert.equal((await requestTopUp()).status, 503);
    assert.equal((await requestTopUp({}, admin)).status, 201);
  } finally {
    process.env.SEPAY_TOPUP_MODE = 'public';
    process.env.SEPAY_ORDER_CHECKOUT_MODE = 'public';
    delete process.env.SEPAY_CHECKOUT_MODE;
  }
});

test('a correct transfer credits its owning wallet once, even on simultaneous webhook retries', async () => {
  const beforeBalance = await walletBalance(customer);
  const requestId = randomUUID();
  assert.equal((await requestTopUp({ amount: 1 })).status, 400);
  const first = await requestTopUp({ clientRequestId: requestId });
  assert.equal(first.status, 201);
  const topUp = first.data;
  assert.equal(topUp.status, 'awaiting_transfer');
  assert.match(topUp.payment.code, /^UNGHO[A-F0-9]{20}$/);
  assert.equal(topUp.payment.content, topUp.payment.code + ' customer');
  const qr = new URL(topUp.payment.qrUrl);
  assert.equal(qr.searchParams.get('amount'), '5000');
  assert.equal(qr.searchParams.get('addInfo'), topUp.payment.content);
  assert.equal((await requestTopUp({ clientRequestId: requestId })).data.id, topUp.id);
  assert.equal((await requestTopUp({ clientRequestId: requestId, amount: 20000 })).status, 409);
  assert.equal(await walletBalance(customer), beforeBalance);
  assert.equal((await request(`/payments/topups/${topUp.id}`, { user: admin })).status, 404);
  assert.ok((await request('/payments/topups', { user: customer })).data.topUps.some(entry => entry.id === topUp.id));

  const incoming = transfer({ id: 20001, content: topUp.payment.content });
  assert.equal((await webhook(incoming, { key: randomBytes(32).toString('hex') })).status, 401);
  const results = await Promise.all([webhook(incoming), webhook(incoming)]);
  assert.ok(results.every(result => result.status === 201 && result.data.status === 'matched'));
  assert.equal(results.filter(result => result.data.duplicate).length, 1);
  assert.equal(await walletBalance(customer), beforeBalance + 5000);
  assert.equal(await walletBalance(admin), 0);

  const credited = (await request(`/payments/topups/${topUp.id}`, { user: customer })).data;
  assert.equal(credited.status, 'credited');
  assert.ok(credited.creditedAt);
  const receipt = (await db.collection('payment_transactions').doc('sepay_20001').get()).data();
  assert.equal(receipt.kind, 'wallet_topup');
  assert.equal(receipt.topUpId, topUp.id);
  assert.equal(receipt.status, 'matched');
  const secondPayment = await webhook({ ...incoming, id: 20002 });
  assert.equal(secondPayment.data.status, 'pending_review');
  assert.equal(await walletBalance(customer), beforeBalance + 5000);
});

test('mismatched bank, amount and old username-only references stay in reconciliation', async () => {
  const beforeBalance = await walletBalance(customer);
  const { data: topUp } = await requestTopUp({ amount: 20000 });
  const incoming = transfer({ id: 20003, content: topUp.payment.content, transferAmount: 20000 });
  assert.equal((await webhook({ ...incoming, transferAmount: 19999 })).data.status, 'pending_review');
  const waiting = (await request(`/payments/topups/${topUp.id}`, { user: customer })).data;
  assert.equal(waiting.status, 'pending_review');
  assert.equal(waiting.reviewReason, 'amount_mismatch');
  assert.equal((await webhook({ ...incoming, id: 20004, transferAmount: 20001 })).data.status, 'pending_review');
  assert.equal((await webhook({ ...incoming, id: 20005, accountNumber: '0000008421' })).data.status, 'pending_review');
  assert.equal((await webhook({ ...incoming, id: 20006, content: 'UNGHO customer' })).data.status, 'pending_review');
  assert.equal(await walletBalance(customer), beforeBalance);

  process.env.SEPAY_TOPUP_MODE = 'off';
  try {
    assert.equal((await requestTopUp()).status, 503);
    assert.equal((await webhook({ ...incoming, id: 20007 })).data.status, 'matched');
  } finally {
    process.env.SEPAY_TOPUP_MODE = 'public';
  }
  assert.equal(await walletBalance(customer), beforeBalance + 20000);
});

test('a newly funded wallet can buy the existing ticket package', async () => {
  const wallet = db.collection('user_balances').doc(admin.uid);
  assert.equal((await wallet.get()).exists, false);
  const { data: topUp } = await requestTopUp({}, admin);
  assert.equal((await webhook(transfer({ id: 20009, content: topUp.payment.content }))).data.status, 'matched');
  assert.equal(await walletBalance(admin), 5000);
  const purchase = await request('/orders', {
    user: admin,
    body: { chungSucCode: 'Hello12345', packageId: 'tickets', quantity: 1 },
  });
  assert.equal(purchase.status, 201);
  assert.equal(purchase.data.balanceAfter, 0);
  assert.equal(purchase.data.status, 'queued');
  assert.equal(await walletBalance(admin), 0);
});

test('a wallet with an invalid balance sends the transfer to reconciliation', async () => {
  await db.collection('user_balances').doc(customer.uid).update({ balance: 5.5 });
  const { data: topUp } = await requestTopUp();
  const result = await webhook(transfer({ id: 20010, content: topUp.payment.content }));
  assert.equal(result.data.status, 'pending_review');
  assert.equal(await walletBalance(customer), 5.5);
  assert.equal((await request(`/payments/topups/${topUp.id}`, { user: customer })).data.reviewReason, 'invalid_wallet_balance');
});

test('the catalogue rollout preserves prices and applies the new products once', async () => {
  const { defaultPackages } = require('../src/config');
  const { initializeModk8Catalogue, publicPackages } = require('../src/services/packageCatalog');
  const catalogue = db.collection('settings').doc('packages');
  const previous = { ...defaultPackages.full_3_ruong, totalBi: 342, price: 25000 };
  await catalogue.update({ full_3_ruong: previous, ruong_skin_ss: { ...defaultPackages.ruong_skin_ss, price: 15000 }, '25_bi_le': { ...defaultPackages['25_bi_le'], enabled: true } });

  await initializeModk8Catalogue(db, defaultPackages);
  const stored = (await catalogue.get()).data();
  const products = publicPackages(stored);
  assert.equal(products.full_3_ruong.totalBi, 340);
  assert.equal(products.full_3_ruong.price, 25000);
  assert.equal(products.ruong_skin_ss.totalBi, 190);
  assert.equal(products.ruong_skin_ss.price, 15000);
  assert.equal(stored['25_bi_le'].enabled, false);
  assert.equal(products['25_bi_le'], undefined);
  assert.equal(products.ve_nhay.price, 40000);
  assert.equal((await payOrder({ packageId: '25_bi_le' })).status, 400);

  await catalogue.update({ ve_nhay: { ...stored.ve_nhay, price: 41000, enabled: false } });
  await initializeModk8Catalogue(db, defaultPackages);
  const edited = (await catalogue.get()).data();
  assert.equal(edited.ve_nhay.price, 41000);
  assert.equal(publicPackages(edited).ve_nhay, undefined);
  await catalogue.update({ ve_nhay: stored.ve_nhay });
});

test('custom tickets use the catalogue price and enforce the per-code range', async () => {
  const buyer = await createUser('modk8-tickets@example.test');
  await db.collection('user_balances').doc(buyer.uid).set({ balance: 100000 });
  const input = { packageId: 've_nhay', chungSucCode: 'TestABC123', quantity: 1, ticketsPerCode: 1500, amount: 1, clientRequestId: randomUUID() };
  const place = (changes) => request('/orders', { user: buyer, body: { ...input, ...changes } });
  for (const invalid of [{ ticketsPerCode: 999 }, { ticketsPerCode: 38001 }, { ticketsPerCode: 1000.5 }, { quantity: 2 }]) {
    assert.equal((await place(invalid)).status, 400);
  }
  assert.equal(await walletBalance(buyer), 100000);
  const order = await place();
  assert.equal(order.status, 201);
  assert.equal(order.data.biTarget, 1500);
  assert.equal(order.data.amount, 60000);
  assert.equal(await walletBalance(buyer), 40000);
  assert.equal((await place()).status, 200);
  assert.equal((await place({ ticketsPerCode: 2000 })).status, 409);
  assert.equal(await walletBalance(buyer), 40000);
});

test('orders spend usable local accounts first and hand off only the remaining tickets', async (context) => {
  const qvtool = require('../src/services/qvtool');
  const { processOrder } = require('../src/services/orderProcessor');
  const docs = db.collection('accounts');
  await Promise.all([
    docs.doc('test-ready').set({ username: 'ready', password: 'fixture', status: 'available', totalUsed: 0 }),
    docs.doc('test-expired').set({ username: 'expired', password: 'fixture', status: 'in_use', claimStartedAt: new Date(0), totalUsed: 0 }),
  ]);
  const batch = context.mock.method(qvtool, 'createBatch', async ({ code, accounts, perCode, source }) => {
    assert.equal(code, 'StockAB123');
    assert.equal(source, 'own');
    assert.equal(perCode, 2);
    assert.deepEqual(accounts.map(a => a.username).sort(), ['expired', 'ready']);
    return { id: 'test-modk8-local' };
  });
  context.mock.method(qvtool, 'waitForBatch', async id => ({ id, status: 'completed', rows: [
    { status: 'success', username: 'ready', reward: 38 }, { status: 'success', username: 'expired', reward: 6 },
  ] }));
  const buyer = await createUser('modk8-chest@example.test');
  await db.collection('user_balances').doc(buyer.uid).set({ balance: 30000 });
  const input = { chungSucCode: 'Chia sẻ mã mời --StockAB123--', packageId: 'full_3_ruong' };
  const created = await request('/orders', { user: buyer, body: input });
  assert.equal(created.status, 201);
  const { orderId } = created.data;
  assert.equal(created.data.biTarget, 340);
  await processOrder(orderId);
  assert.equal(batch.mock.callCount(), 1);
  assert.equal((await docs.doc('test-expired').get()).data().status, 'cooldown');

  const queuePath = '/admin/modk8/orders';
  assert.equal((await request(queuePath)).status, 401);
  assert.equal((await request(queuePath, { user: buyer })).status, 403);
  const queue = await request(queuePath, { user: admin });
  assert.equal(queue.status, 200);
  const pending = queue.data.orders.find(order => order.id === orderId);
  assert.equal(pending.status, 'awaiting_provider');
  assert.equal(pending.code, 'StockAB123');
  assert.equal(pending.done, 44);
  assert.equal(pending.remaining, 296);
  assert.equal(pending.suggestion, 'Full 3 Rương (340 vé)');
  const customerOrder = (await orderStatus(orderId, buyer)).data;
  assert.equal(customerOrder.modk8, undefined);
  assert.equal(customerOrder.status, 'awaiting_provider');

  const update = (body, user = admin) => request(`${queuePath}/${orderId}`, { method: 'PATCH', user, body });
  assert.equal((await update({ action: 'start' }, buyer)).status, 403);
  assert.equal((await update({ action: 'progress', tickets: 190 })).status, 409);
  assert.equal((await update({ action: 'start' })).data.order.status, 'provider_processing');
  assert.equal((await update({ action: 'progress', tickets: 190 })).data.order.done, 234);
  assert.equal((await update({ action: 'progress', tickets: 100 })).status, 409);
  assert.equal((await update({ action: 'progress', tickets: 340 })).data.order.status, 'completed');
  assert.equal((await update({ action: 'progress', tickets: 340 })).data.order.done, 384);
  assert.equal((await orderStatus(orderId, buyer)).data.status, 'completed');
  assert.equal((await request(queuePath, { user: admin })).data.orders.some(order => order.id === orderId), false);
});

test('a pending local batch must finish before an existing order is handed off', async (context) => {
  const qvtool = require('../src/services/qvtool');
  const { processOrder } = require('../src/services/orderProcessor');
  const orderRef = db.collection('orders').doc(randomBytes(10).toString('hex').toUpperCase());
  const batchId = 'test-modk8-wait';
  const batch = context.mock.method(qvtool, 'createBatch', async () => assert.fail('A new provider batch must not be created'));
  let mode = 'pending';
  context.mock.method(qvtool, 'waitForBatch', async id => {
    assert.equal(id, batchId);
    if (mode === 'offline') throw new Error('Provider offline');
    if (mode === 'pending') return { id, status: 'running', timedOut: true };
    return { id, status: 'completed', rows: [{ status: 'success', username: 'fixture', reward: 38 }] };
  });
  await orderRef.set({ packageId: 'full_3_ruong', packageName: 'FULL 3 RƯƠNG CŨ', biTarget: 342, accRequired: 9, biPerAcc: 38,
    userId: customer.uid, paymentStatus: 'paid', paymentMethod: 'balance', status: 'processing', createdAt: new Date(),
    chungSucCode: 'WaitABC123', qvtoolSource: 'own', qvtoolBatchPending: true, qvtoolBatchId: batchId });
  await processOrder(orderRef.id);
  assert.equal((await orderRef.get()).data().status, 'processing');
  mode = 'offline';
  await processOrder(orderRef.id);
  assert.equal((await orderRef.get()).data().qvtoolBatchPending, true);
  mode = 'finished';
  await processOrder(orderRef.id);
  const current = (await orderRef.get()).data();
  assert.equal(batch.mock.callCount(), 0);
  assert.equal(current.status, 'awaiting_provider');
  assert.equal(current.biDone, 38);
  assert.equal(current.biTarget, 342);
  assert.equal(current.modk8.localTickets, 38);
});

async function seedStoppableOrder(fields = {}) {
  const order = db.collection('orders').doc(randomBytes(10).toString('hex').toUpperCase());
  await order.set({
    packageId: 'ruong_skin_ss', packageName: 'RƯƠNG SS', chungSucCode: 'StopABC123',
    userId: customer.uid, paymentMethod: 'balance', paymentStatus: 'paid', status: 'queued',
    biDone: 0, biTarget: 190, accRequired: 5, biPerAcc: 38, createdAt: new Date(), ...fields,
  });
  return order;
}

const stopOrder = (id, user = admin) => request(`/admin/orders/${id}/stop`, { user, method: 'POST' });

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('only the admin can stop a queued order and repeat the action safely', async () => {
  const order = await seedStoppableOrder({ biDone: 6 });
  const unpaid = await seedStoppableOrder({ status: 'awaiting_payment', paymentStatus: 'unpaid', paymentMethod: 'sepay' });
  const balance = await walletBalance(customer);
  assert.equal((await stopOrder(order.id, null)).status, 401);
  assert.equal((await stopOrder(order.id, customer)).status, 403);
  assert.equal((await stopOrder(unpaid.id)).status, 409);
  assert.equal((await request('/orders', { user: customer })).data.canStopOrders, undefined);
  assert.equal((await request('/orders', { user: admin })).data.canStopOrders, true);
  assert.equal((await stopOrder(order.id)).status, 200);
  const first = (await order.get()).data();
  assert.equal(first.stopRequestedBy, admin.uid);
  assert.equal((await stopOrder(order.id)).data.order.status, 'stopped');
  const data = (await orderStatus(order.id)).data;
  assert.equal(data.biDone, 6);
  assert.equal(data.paymentStatus, 'paid');
  assert.equal(data.stopRequestedBy, undefined);
  assert.equal(data.stoppedAt, first.stoppedAt.toDate().toISOString());
  assert.equal(await walletBalance(customer), balance);
  const { processOrder } = require('../src/services/orderProcessor');
  assert.equal((await processOrder(order.id)).success, false);
});

test('stopping while the worker claims accounts prevents the next provider submission', { timeout: 12000 }, async context => {
  const order = await seedStoppableOrder();
  const account = db.collection('accounts').doc('test-stop-ready');
  await account.set({ username: 'stop-ready', password: 'fixture', status: 'available', totalUsed: 0 });
  const qvtool = require('../src/services/qvtool');
  const accountPool = require('../src/services/accountPool');
  const { processOrder } = require('../src/services/orderProcessor');
  const providerCall = context.mock.method(qvtool, 'createBatch', async () => assert.fail('A stopped order cannot submit a batch'));
  const originalClaim = accountPool.claimAvailableAccounts;
  const claimed = deferred();
  const release = deferred();
  context.mock.method(accountPool, 'claimAvailableAccounts', async count => {
    const accounts = await originalClaim(count);
    claimed.resolve(accounts);
    await release.promise;
    return accounts;
  });

  const worker = processOrder(order.id);
  try {
    const accounts = await Promise.race([claimed.promise, worker.then(() => assert.fail('Worker did not claim the account'))]);
    assert.equal(accounts[0].id, account.id);
    assert.equal((await stopOrder(order.id)).data.order.status, 'stopped');
  } finally {
    release.resolve();
    await worker;
  }
  assert.equal((await account.get()).data().status, 'available');
  assert.equal(providerCall.mock.callCount(), 0);
  assert.equal((await order.get()).data().status, 'stopped');
});

test('a stop during submission waits for the same provider batch and records it once', { timeout: 15000 }, async context => {
  const order = await seedStoppableOrder();
  const batchId = 'test-stop-after-current';
  const qvtool = require('../src/services/qvtool');
  const { processOrder } = require('../src/services/orderProcessor');
  const submitting = deferred();
  const respond = deferred();
  const create = context.mock.method(qvtool, 'createBatch', async () => {
    submitting.resolve();
    await respond.promise;
    return { id: batchId };
  });
  context.mock.method(qvtool, 'waitForBatch', async id => ({ id, status: 'running', timedOut: true }));
  let status = 'running';
  const poll = context.mock.method(qvtool, 'getBatch', async id => {
    assert.equal(id, batchId);
    return { id, status, rows: [{ username: 'stop-ready', status: 'success', reward: 6 }] };
  });

  const worker = processOrder(order.id);
  try {
    await Promise.race([submitting.promise, worker.then(() => assert.fail('Batch was never reserved'))]);
    assert.equal((await stopOrder(order.id)).status, 202);
    assert.equal((await orderStatus(order.id)).data.status, 'stopping');
    assert.equal((await stopOrder(order.id)).status, 202);
    assert.equal((await processOrder(order.id)).success, false);
    assert.equal(poll.mock.callCount(), 0);
  } finally {
    respond.resolve();
    await worker;
  }
  await processOrder(order.id);
  assert.equal((await order.get()).data().status, 'stopping');
  assert.equal((await db.collection('accounts').doc('test-stop-ready').get()).data().status, 'in_use');
  status = 'completed';
  await Promise.all([processOrder(order.id), processOrder(order.id)]);
  const finished = (await order.get()).data();
  assert.equal(finished.status, 'stopped');
  assert.equal(finished.biDone, 6);
  assert.equal(finished.qvtoolBatchPending, false);
  assert.equal(create.mock.callCount(), 1);
  assert.equal((await db.collection('accounts').doc('test-stop-ready').get()).data().totalUsed, 1);
});

test('a submitted MODK8 order can record external tickets when the admin confirms stopping', async () => {
  const order = await seedStoppableOrder({ status: 'provider_processing', provider: 'modk8', biDone: 54, modk8: { localTickets: 44, deliveredTickets: 10 } });
  const action = (type, tickets) => request(`/admin/modk8/orders/${order.id}`, { user: admin, method: 'PATCH', body: { action: type, tickets } });
  assert.equal((await stopOrder(order.id)).data.order.status, 'provider_stopping');
  const queue = (await request('/admin/modk8/orders', { user: admin })).data.orders;
  assert.equal(queue.some(item => item.id === order.id && item.status === 'provider_stopping'), true);
  assert.equal((await action('progress', 20)).status, 409);
  assert.equal((await action('finish_stop', 5)).status, 409);
  const stopped = (await action('finish_stop', 20)).data.order;
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.done, 64);
  assert.equal((await action('finish_stop', 20)).data.order.done, 64);
  assert.equal((await orderStatus(order.id)).data.biDone, 64);
  assert.equal((await request('/admin/modk8/orders', { user: admin })).data.orders.some(item => item.id === order.id), false);
});

const eventModePath = '/admin/event-mode';
const setMode = (mode, user = admin) => request(eventModePath, { user, method: 'PUT', body: { mode } });
const clearMode = () => db.collection('settings').doc('event_mode').delete();

async function eventBuyer(name) {
  const buyer = await createUser(`${name}@example.test`);
  await db.collection('user_balances').doc(buyer.uid).set({ balance: 100000 });
  return buyer;
}

function buyEventPackage(buyer, options = {}) {
  return request('/orders', { user: buyer, body: {
    chungSucCode: 'ModeABC123', packageId: 'ruong_skin_ss', clientRequestId: randomUUID(), ...options,
  } });
}

test('pausing requires the verified admin and blocks new wallet and SePay orders before charging', async () => {
  const buyer = await eventBuyer('event-mode-paused');
  assert.equal((await request(eventModePath)).status, 401);
  assert.equal((await request(eventModePath, { user: buyer })).status, 403);
  assert.equal((await request(eventModePath, { user: admin })).data.mode, 'auto');
  assert.equal((await setMode('paused', buyer)).status, 403);
  assert.equal((await setMode('invalid')).status, 400);
  const requestId = randomUUID();
  const accepted = await buyEventPackage(buyer, { clientRequestId: requestId });
  assert.equal(accepted.status, 201);
  const initialBalance = await walletBalance(buyer);

  try {
    assert.deepEqual((await setMode('paused')).data, { mode: 'paused' });
    assert.equal((await request(eventModePath, { user: admin })).data.mode, 'paused');
    const blocked = await buyEventPackage(buyer);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.code, 'event_paused');
    assert.equal((await payOrder({ packageId: 'full_3_ruong' }, buyer)).data.code, 'event_paused');
    assert.equal(await walletBalance(buyer), initialBalance);
    assert.equal((await db.collection('orders').where('userId', '==', buyer.uid).get()).size, 1);
    const repeat = await buyEventPackage(buyer, { clientRequestId: requestId });
    assert.equal(repeat.status, 200);
    assert.equal(repeat.data.orderId, accepted.data.orderId);
    assert.equal(repeat.data.status, 'queued');
    const config = (await request('/payments/config', { user: buyer })).data;
    assert.equal(config.enabled, false);
    assert.equal(config.topUp.enabled, true);
  } finally {
    await clearMode();
  }
});

test('QVTool mode uses local accounts and preserves progress while waiting for stock', async context => {
  const buyer = await eventBuyer('event-mode-stock');
  const qvtool = require('../src/services/qvtool');
  const { processOrder } = require('../src/services/orderProcessor');
  const { findNextOrder } = require('../src/services/orderWorker');
  const account = db.collection('accounts').doc('test-event-mode-stock');
  try {
    assert.equal((await setMode('qvtool')).status, 200);
    const placed = await buyEventPackage(buyer);
    assert.equal(placed.status, 201);
    assert.equal(placed.data.fulfillmentMode, undefined);
    const id = placed.data.orderId;
    const ref = db.collection('orders').doc(id);
    assert.equal((await ref.get()).data().fulfillmentMode, 'qvtool');
    const send = context.mock.method(qvtool, 'createBatch', async ({ source, accounts, perCode }) => {
      assert.equal(source, 'own');
      assert.equal(perCode, 1);
      assert.deepEqual(accounts.map(item => item.id), [account.id]);
      return { id: 'test-event-mode-qvtool' };
    });
    context.mock.method(qvtool, 'waitForBatch', async batchId => ({ id: batchId, status: 'completed', rows: [
      { status: 'success', username: 'stock-mode-fixture', reward: 6 },
    ] }));
    await processOrder(id);
    assert.equal(send.mock.callCount(), 0);
    assert.equal((await ref.get()).data().status, 'awaiting_stock');

    await setMode('modk8');
    await account.set({ username: 'stock-mode-fixture', password: 'fixture', status: 'available', totalUsed: 0 });
    assert.equal((await findNextOrder()).id, id);
    await processOrder(id);
    const waiting = (await ref.get()).data();
    assert.equal(send.mock.callCount(), 1);
    assert.equal(waiting.status, 'awaiting_stock');
    assert.equal(waiting.biDone, 6);
    assert.equal(waiting.modk8, undefined);
    assert.equal((await stopOrder(id)).data.order.status, 'stopped');
  } finally {
    await clearMode();
    await account.delete();
  }
});

test('MODK8 mode enters the manual queue after wallet or bulk SePay payment', async () => {
  const buyer = await eventBuyer('event-mode-modk8');
  const account = db.collection('accounts').doc('test-modk8-mode-available');
  await account.set({ username: 'modk8-mode-fixture', password: 'fixture', status: 'available', totalUsed: 0 });
  try {
    assert.equal((await setMode('modk8')).status, 200);
    const unsupported = await buyEventPackage(buyer, { packageId: 'tickets' });
    assert.equal(unsupported.status, 409);
    assert.equal(unsupported.data.code, 'event_package_unavailable');
    assert.equal(await walletBalance(buyer), 100000);
    const walletOrder = await buyEventPackage(buyer);
    assert.equal(walletOrder.status, 201);
    assert.equal(walletOrder.data.status, 'awaiting_provider');
    assert.equal(await walletBalance(buyer), 85000);
    assert.equal((await account.get()).data().status, 'available');
    const { processOrder } = require('../src/services/orderProcessor');
    assert.equal((await processOrder(walletOrder.data.orderId)).success, false);

    const checkout = await payOrder({ packageId: 'full_3_ruong', chungSucCodes: ['ModeABC123', 'ModeXYZ123'] }, buyer);
    assert.equal(checkout.status, 201);
    assert.equal(checkout.data.status, 'awaiting_payment');
    const batchQuery = db.collection('orders').where('checkoutId', '==', checkout.data.orderId);
    assert.equal((await batchQuery.get()).empty, true);
    await setMode('qvtool');
    assert.equal((await webhook(transfer({ id: 31001, order: checkout.data }))).data.status, 'matched');
    const jobs = (await batchQuery.get()).docs.map(doc => doc.data());
    assert.equal(jobs.length, 2);
    for (const job of jobs) {
      assert.equal(job.fulfillmentMode, 'modk8');
      assert.equal(job.status, 'awaiting_provider');
      assert.equal(job.provider, 'modk8');
      assert.equal(job.modk8.localTickets, 0);
      assert.equal(job.biTarget, 340);
    }
    assert.equal((await account.get()).data().status, 'available');
  } finally {
    await clearMode();
    await account.delete();
  }
});

test('a transfer for an old checkout goes to reconciliation while event intake is paused', async () => {
  const buyer = await eventBuyer('event-mode-old-qr');
  const checkout = await payOrder({ packageId: 'ruong_skin_ss' }, buyer);
  assert.equal(checkout.status, 201);
  try {
    await setMode('paused');
    assert.equal((await orderStatus(checkout.data.orderId, buyer)).data.orderingPaused, true);
    const payload = transfer({ id: 31002, order: checkout.data });
    assert.equal((await webhook(payload)).data.status, 'pending_review');
    assert.equal((await webhook(payload)).data.duplicate, true);
    const order = (await orderStatus(checkout.data.orderId, buyer)).data;
    assert.equal(order.paymentReviewReason, 'event_paused');
    assert.equal(order.paymentStatus, 'pending_review');
    assert.equal(order.status, 'awaiting_payment');
    assert.equal((await db.collection('payment_transactions').doc('sepay_31002').get()).data().reason, 'event_paused');

    await setMode('modk8');
    assert.equal((await webhook({ ...payload, id: 31003 })).data.status, 'pending_review');
    assert.equal((await orderStatus(order.id, buyer)).data.status, 'awaiting_payment');
  } finally {
    await clearMode();
  }
});

const runnerSettings = '/admin/modk8/runner';

function runnerRequest(path, key, body = {}) {
  return request(`/workers/modk8${path}`, { body, headers: key ? { Authorization: `Bearer ${key}` } : {} });
}

async function pairRunner(maxCost = 2000) {
  const answer = await request(runnerSettings, { user: admin, method: 'PUT', body: { maxCost } });
  assert.equal(answer.status, 200);
  return answer.data.key;
}

async function seedRunnerOrder(code, fields = {}) {
  return seedStoppableOrder({
    status: 'awaiting_provider', provider: 'modk8', amount: 15000, createdAt: new Date(0),
    chungSucCode: code, modk8: { localTickets: 0, deliveredTickets: 0 }, ...fields,
  });
}

test('the MODK8 runner key is issued only to an admin and can be revoked', async () => {
  assert.equal((await runnerRequest('/claim')).status, 401);
  assert.equal((await request(runnerSettings, { user: customer, method: 'PUT', body: { maxCost: 2000 } })).status, 403);
  assert.equal((await request(runnerSettings, { user: admin, method: 'PUT', body: { maxCost: 0 } })).status, 400);
  const key = await pairRunner();
  assert.match(key, /^mk8_[A-Za-z0-9_-]{43}$/);
  const settings = (await request(runnerSettings, { user: admin })).data;
  assert.deepEqual(settings, { enabled: true, maxCost: 2000 });
  const raw = (await db.collection('settings').doc('modk8_automation').get()).data();
  assert.notEqual(raw.keyHash, key);
  assert.equal(Object.hasOwn(raw, 'key'), false);
  const disable = await request(runnerSettings, { user: admin, method: 'DELETE' });
  assert.equal(disable.data.enabled, false);
  assert.equal((await runnerRequest('/claim', key)).status, 401);
});

test('the runner authorizes one purchase within the budget and guards against repeat submission', async () => {
  const key = await pairRunner(2100);
  const manuallyStarted = await seedRunnerOrder('ManualA123', { status: 'provider_processing' });
  const first = await seedRunnerOrder('RunnerA123', { amount: 1200 });
  const next = await seedRunnerOrder('RunnerA123', { createdAt: new Date(1) });
  const claim = (await runnerRequest('/claim', key)).data.order;
  assert.equal(claim.id, first.id);
  assert.equal(claim.code, 'RunnerA123');
  assert.deepEqual(claim.offer, { label: 'Rương SS', tickets: 190 });
  assert.equal(claim.limit, 1200);
  assert.equal(claim.userId, undefined);
  assert.equal((await request(`/admin/modk8/orders/${first.id}`, { user: admin, method: 'PATCH', body: { action: 'start' } })).status, 409);
  const authorize = cost => runnerRequest(`/orders/${first.id}/authorize`, key, { attemptId: claim.attemptId, cost });
  assert.equal((await authorize(1201)).data.code, 'price_limit');
  const attempts = await Promise.all([authorize(100), authorize(100)]);
  assert.deepEqual(attempts.map(item => item.status).sort(), [200, 409]);
  const report = () => runnerRequest(`/orders/${first.id}/outcome`, key, { attemptId: claim.attemptId, result: 'sent' });
  assert.equal((await report()).data.phase, 'sent');
  assert.equal((await report()).data.phase, 'sent');
  const firstOrder = (await first.get()).data();
  assert.equal(firstOrder.status, 'provider_processing');
  assert.equal(firstOrder.modk8.automation.cost, 100);
  assert.equal(firstOrder.biDone, 0);
  assert.equal((await manuallyStarted.get()).data().modk8.automation, undefined);

  const duplicate = (await runnerRequest('/claim', key)).data.order;
  assert.equal(duplicate.id, next.id);
  const authorization = await runnerRequest(`/orders/${next.id}/authorize`, key, { attemptId: duplicate.attemptId, cost: 100 });
  assert.equal(authorization.data.code, 'existing_code');
  const outcome = await runnerRequest(`/orders/${next.id}/outcome`, key, { attemptId: duplicate.attemptId, result: 'review', reason: 'existing_code' });
  assert.equal(outcome.data.phase, 'review');
});

test('a stopped or uncertain MODK8 submission never goes back to the automatic send queue', async () => {
  const key = await pairRunner();
  const stopped = await seedRunnerOrder('RunnerB123');
  const claim = (await runnerRequest('/claim', key)).data.order;
  assert.equal(claim.id, stopped.id);
  assert.equal((await stopOrder(stopped.id)).data.order.status, 'stopped');
  const rejected = await runnerRequest(`/orders/${stopped.id}/authorize`, key, { attemptId: claim.attemptId, cost: 100 });
  assert.equal(rejected.data.code, 'stale_attempt');

  const uncertain = await seedRunnerOrder('RunnerC123');
  const picked = (await runnerRequest('/claim', key)).data.order;
  assert.equal(picked.id, uncertain.id);
  const target = `/orders/${uncertain.id}`;
  assert.equal((await runnerRequest(`${target}/authorize`, key, { attemptId: picked.attemptId, cost: 100 })).status, 200);
  const report = await runnerRequest(`${target}/outcome`, key, { attemptId: picked.attemptId, result: 'review', reason: 'unverified_submission' });
  assert.equal(report.data.phase, 'review');
  assert.equal((await uncertain.get()).data().status, 'provider_processing');
  assert.notEqual((await runnerRequest('/claim', key)).data.order?.id, uncertain.id);
  assert.equal((await request(runnerSettings, { user: admin, method: 'DELETE' })).status, 200);
});

test('only verified admins can view and export the whole ACC inventory without password fields', async () => {
  const first = db.collection('accounts').doc('inventory-fixture-01');
  const second = db.collection('accounts').doc('inventory-fixture-02');
  await Promise.all([
    first.set({ username: 'fixture-inventory-a', status: 'available', password: 'test-secret-alpha' }),
    second.set({ username: 'fixture-inventory-b', status: 'dead', password: 'test-secret-bravo' }),
  ]);
  for (const path of ['/accounts/inventory', '/accounts/export']) {
    assert.equal((await request(path)).status, 401);
    assert.equal((await request(path, { user: customer })).status, 403);
  }
  assert.equal((await request('/accounts/inventory?cursor=invalid%2Fid', { user: admin })).status, 400);

  const accounts = [];
  let cursor = null;
  do {
    const query = new URLSearchParams({ limit: '1', ...(cursor && { cursor }) });
    const page = await request(`/accounts/inventory?${query}`, { user: admin });
    assert.equal(page.status, 200);
    assert.equal(page.data.accounts.length, 1);
    accounts.push(...page.data.accounts);
    cursor = page.data.nextCursor;
  } while (cursor);
  assert.equal(accounts.find(row => row.id === first.id).username, 'fixture-inventory-a');
  assert.equal(accounts.find(row => row.id === second.id).status, 'Đã hỏng');
  assert.equal(new Set(accounts.map(row => row.id)).size, accounts.length);
  assert.equal(accounts.some(row => Object.hasOwn(row, 'password')), false);

  const response = await fetch(base + '/accounts/export', { headers: { Authorization: `Bearer ${admin.token}` } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/plain; charset=utf-8/i);
  assert.match(response.headers.get('content-disposition'), /attachment; filename="danh-sach-kho-acc\.txt"/);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const file = await response.text();
  assert.match(file, /^Tên đăng nhập\tTrạng thái\r\n/);
  assert.match(file, /fixture-inventory-a\tSẵn sàng/);
  assert.match(file, /fixture-inventory-b\tĐã hỏng/);
  assert.doesNotMatch(file, /test-secret-(alpha|bravo)/);
  assert.equal(file.trimEnd().split('\r\n').length, accounts.length + 1);
});
