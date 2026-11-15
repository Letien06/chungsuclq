const crypto = require('node:crypto');
const { PAUSED, readEventMode, paidOrderQueueFields } = require('./eventMode');

const ORDER_PREFIX = 'CSLQ';
const TOPUP_PREFIX = 'UNGHO';
const WALLET_TOPUPS = 'wallet_topups';
const PAYMENT_CODE = /(?:^|[^A-Z0-9])((?:CSLQ|UNGHO)[A-F0-9]{20})(?![A-Z0-9])/g;

function getPaymentConfig(env = process.env) {
  return {
    checkoutMode: env.SEPAY_ORDER_CHECKOUT_MODE || 'off',
    topUpMode: env.SEPAY_TOPUP_MODE || env.SEPAY_CHECKOUT_MODE || 'off',
    secret: env.SEPAY_WEBHOOK_SECRET || '',
    accountNumber: String(env.SEPAY_ACCOUNT_NUMBER || '').trim(),
    accountName: String(env.SEPAY_ACCOUNT_NAME || '').trim(),
    bankCode: 'MB',
    gateway: 'MBBank',
  };
}
function isReceiverConfigured(config) {
  return config.secret.length >= 32 && /^\d{6,20}$/.test(config.accountNumber)
    && config.accountNumber.endsWith('8421') && Boolean(config.accountName);
}

function canUseSepayMode(config, mode, user, adminEmails) {
  if (!isReceiverConfigured(config)) return false;
  if (mode === 'public') return true;
  const email = String(user?.email || '').toLowerCase();
  return mode === 'admin' && user?.email_verified === true && adminEmails.includes(email);
}

function canCreateSepayOrder(config, user, adminEmails) {
  return canUseSepayMode(config, config.checkoutMode, user, adminEmails);
}

function canCreateTopUp(config, user, adminEmails) {
  return canUseSepayMode(config, config.topUpMode, user, adminEmails);
}

function verifySignature(rawBody, headers, secret, now = Date.now()) {
  if (!secret || secret.length < 32 || !Buffer.isBuffer(rawBody)) return false;
  const timestamp = String(headers['x-sepay-timestamp'] || '');
  const signature = String(headers['x-sepay-signature'] || '');
  if (!/^\d{10}$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > 300
    || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = crypto.createHmac('sha256', secret).update(timestamp + '.').update(rawBody).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'));
}
function extractPaymentCode(payload) {
  const matches = new Set();
  for (const value of [payload.code, payload.content]) {
    if (typeof value !== 'string') continue;
    for (const match of value.toUpperCase().matchAll(PAYMENT_CODE)) matches.add(match[1]);
  }
  return matches.size === 1 ? [...matches][0] : null;
}
function paymentInstructions(orderId, amount, config) {
  return transferInstructions(ORDER_PREFIX + orderId, amount, config);
}

function transferInstructions(code, amount, config, content = code) {
  const query = new URLSearchParams({ amount: String(amount), addInfo: content, accountName: config.accountName });
  return {
    code, content, amount, bankCode: config.bankCode, bankName: 'MBBank', gateway: config.gateway,
    accountNumber: config.accountNumber, accountName: config.accountName,
    qrUrl: `https://img.vietqr.io/image/MB-${encodeURIComponent(config.accountNumber)}-compact2.png?${query}`,
  };
}

function queuePaidOrder(db, tx, orderRef, order, transferId, timestamp) {
  const paid = { paymentStatus: 'paid', paidAt: timestamp, paymentTransactionId: transferId, paymentReviewReason: null };
  const fulfillment = paidOrderQueueFields(order.fulfillmentMode, timestamp);
  if (!order.fulfillmentLines) {
    tx.update(orderRef, { ...paid, ...fulfillment, queuedAt: timestamp });
    return;
  }

  // Bulk checkout has one transfer. Each invite code becomes its own job in
  // the existing queue, with prices and targets frozen at checkout.
  for (const [index, line] of order.fulfillmentLines.entries()) {
    const jobRef = db.collection('orders').doc(`${orderRef.id}-${index + 1}`);
    tx.create(jobRef, {
      ...line, userId: order.userId, userEmail: order.userEmail, customerName: order.customerName,
      packageId: order.packageId, packageName: order.packageName, unitPrice: order.unitPrice,
      paymentMethod: 'sepay', paymentStatus: 'paid', checkoutId: orderRef.id, paidAt: timestamp,
      ...(order.fulfillmentMode && { fulfillmentMode: order.fulfillmentMode }),
      ...fulfillment, biDone: 0, retryCount: 0, createdAt: timestamp, queuedAt: timestamp,
    });
  }
  tx.update(orderRef, { ...paid, status: 'submitted' });
}

async function recordTransfer(db, payload, config, timestamp) {
  if (!payload || !Number.isSafeInteger(payload.id) || payload.id <= 0) {
    const error = new Error('Invalid SePay transaction ID');
    error.status = 400;
    throw error;
  }
  const receiptRef = db.collection('payment_transactions').doc(`sepay_${payload.id}`);
  const code = extractPaymentCode(payload);
  const isTopUp = code?.startsWith(TOPUP_PREFIX) === true;
  const prefix = isTopUp ? TOPUP_PREFIX : ORDER_PREFIX;
  const targetRef = code ? db.collection(isTopUp ? WALLET_TOPUPS : 'orders').doc(code.slice(prefix.length)) : null;
  return db.runTransaction(async (tx) => {
    const receipt = await tx.get(receiptRef);
    if (receipt.exists) return { duplicate: true, status: receipt.data().status };
    const targetSnap = targetRef ? await tx.get(targetRef) : null;
    const target = targetSnap?.data();
    const amount = payload.transferAmount;
    const account = String(payload.accountNumber || '').trim();
    const gateway = String(payload.gateway || '').trim().toLowerCase();
    let reason = null;
    if (payload.transferType !== 'in') reason = 'not_incoming';
    else if (account !== config.accountNumber || gateway !== config.gateway.toLowerCase()) reason = 'wrong_recipient';
    else if (!code) reason = 'missing_or_ambiguous_code';
    else if (!target) reason = isTopUp ? 'topup_not_found' : 'order_not_found';
    else if (target.payment?.code !== code || (!isTopUp && target.paymentMethod !== 'sepay')) reason = 'wrong_payment_method';
    else if (target.payment.accountNumber !== account || target.payment.gateway?.toLowerCase() !== gateway) reason = 'wrong_order_recipient';
    else if (isTopUp && target.status === 'credited') reason = 'topup_already_credited';
    else if (isTopUp && (!target.userId || !['awaiting_transfer', 'pending_review'].includes(target.status))) reason = 'topup_not_payable';
    else if (!isTopUp && target.paymentStatus === 'paid') reason = 'order_already_paid';
    else if (!isTopUp && target.status !== 'awaiting_payment') reason = 'order_not_payable';
    else if (!isTopUp && target.paymentReviewReason === 'event_paused') reason = 'event_paused';
    else if (!Number.isSafeInteger(amount) || amount <= 0 || amount !== target.amount || amount !== target.payment.amount) reason = 'amount_mismatch';
    else if (!isTopUp && await readEventMode(db, tx) === PAUSED) reason = 'event_paused';

    // Read the wallet before writing the ledger or either payment document.
    // Payment confirmation and the balance delta are committed together.
    const balanceRef = isTopUp && !reason ? db.collection('user_balances').doc(target.userId) : null;
    let balanceAfter = null;
    if (balanceRef) {
      const wallet = await tx.get(balanceRef);
      const current = Number(wallet.data()?.balance ?? 0);
      balanceAfter = current + amount;
      if (!Number.isSafeInteger(current) || current < 0 || !Number.isSafeInteger(balanceAfter)) {
        reason = 'invalid_wallet_balance';
      }
    }

    const status = reason ? 'pending_review' : 'matched';
    const targetId = target?.payment?.code === code ? targetRef.id : null;
    tx.create(receiptRef, {
      provider: 'sepay', transactionId: payload.id, status, reason,
      kind: isTopUp ? 'wallet_topup' : code ? 'order_payment' : null,
      orderId: isTopUp ? null : targetId,
      topUpId: isTopUp ? targetId : null,
      userEmail: isTopUp && targetId ? target.userEmail ?? null : null,
      code,
      amount: Number.isFinite(amount) ? amount : null,
      expectedAmount: target?.amount ?? null, accountNumber: account.slice(0, 40),
      gateway: String(payload.gateway || '').slice(0, 80),
      transferType: String(payload.transferType || '').slice(0, 10),
      content: String(payload.content || '').slice(0, 1000),
      referenceCode: String(payload.referenceCode || '').slice(0, 200),
      transactionDate: String(payload.transactionDate || '').slice(0, 80),
      receivedAt: timestamp,
    });
    if (balanceRef && !reason) {
      tx.set(balanceRef, {
        balance: balanceAfter,
        email: target.userEmail ?? null,
        updatedAt: new Date().toISOString(),
      }, { merge: true });
      tx.update(targetRef, { status: 'credited', creditedAt: timestamp, paymentTransactionId: payload.id, reviewReason: null });
    } else if (!reason) {
      queuePaidOrder(db, tx, targetRef, target, payload.id, timestamp);
    } else if (reason === 'amount_mismatch' || reason === 'invalid_wallet_balance' || reason === 'event_paused') {
      tx.update(targetRef, isTopUp
        ? { status: 'pending_review', reviewReason: reason }
        : { paymentStatus: 'pending_review', paymentReviewReason: reason });
    }
    return { duplicate: false, status };
  });
}
module.exports = {
  TOPUP_PREFIX, WALLET_TOPUPS,
  getPaymentConfig, isReceiverConfigured, canCreateSepayOrder, canCreateTopUp,
  verifySignature, paymentInstructions, transferInstructions, recordTransfer,
};
