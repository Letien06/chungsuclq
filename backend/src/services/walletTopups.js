const { createHash } = require('node:crypto');
const { adminGoogleEmails } = require('../config');
const { canCreateTopUp, transferInstructions, TOPUP_PREFIX, WALLET_TOPUPS } = require('./sepay');

const TOP_UP_AMOUNTS = [5000, 20000, 30000, 50000, 100000, 180000, 200000, 500000];

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

async function createTopUp(db, user, input, paymentConfig, timestamp) {
  const { amount, clientRequestId } = input || {};
  if (!TOP_UP_AMOUNTS.includes(amount)) fail(400, 'Số tiền nạp không hợp lệ.');
  if (typeof clientRequestId !== 'string' || !/^[A-Za-z0-9_-]{12,120}$/.test(clientRequestId)) {
    fail(400, 'Mã yêu cầu nạp tiền không hợp lệ.');
  }

  // The same signed-in customer retrying the same request reaches the same
  // document. The transfer code is unique and bound to the wallet's UID.
  const id = createHash('sha256')
    .update(JSON.stringify([user.uid, clientRequestId]))
    .digest('hex').slice(0, 20).toUpperCase();
  const ref = db.collection(WALLET_TOPUPS).doc(id);
  return db.runTransaction(async (tx) => {
    const existing = (await tx.get(ref)).data();
    if (existing) {
      if (existing.userId !== user.uid || existing.amount !== amount) {
        fail(409, 'Mã yêu cầu đã được dùng cho một khoản nạp khác.');
      }
      return { id, ...existing, duplicate: true };
    }
    if (!canCreateTopUp(paymentConfig, user, adminGoogleEmails)) {
      fail(503, 'Nạp tiền tự động chưa mở cho tài khoản này.');
    }
    const code = TOPUP_PREFIX + id;
    const username = String(user.email || '').split('@')[0].replace(/[^a-z0-9]/gi, '').slice(0, 19);
    const content = username ? `${code} ${username}` : code;
    const topUp = {
      userId: user.uid,
      userEmail: user.email || null,
      amount,
      status: 'awaiting_transfer',
      payment: transferInstructions(code, amount, paymentConfig, content),
      createdAt: timestamp,
    };
    tx.create(ref, topUp);
    return { id, ...topUp, createdAt: new Date(), duplicate: false };
  });
}

function toPublicTopUp(id, topUp) {
  const toIso = (value) => (value instanceof Date ? value : value?.toDate?.())?.toISOString() ?? null;
  return {
    id,
    amount: topUp.amount,
    status: topUp.status,
    payment: topUp.payment,
    reviewReason: topUp.reviewReason ?? null,
    createdAt: toIso(topUp.createdAt),
    creditedAt: toIso(topUp.creditedAt),
  };
}

module.exports = { TOP_UP_AMOUNTS, createTopUp, toPublicTopUp };
