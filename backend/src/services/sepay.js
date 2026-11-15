const crypto = require('node:crypto');

const PREFIX = 'CSLQ';
const PAYMENT_CODE = /(?:^|[^A-Z0-9])(CSLQ[A-F0-9]{20})(?![A-Z0-9])/g;

function getPaymentConfig(env = process.env) {
  return {
    checkoutMode: env.SEPAY_CHECKOUT_MODE || 'off',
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

function canCreateSepayOrder(config, user, adminEmails) {
  if (!isReceiverConfigured(config)) return false;
  if (config.checkoutMode === 'public') return true;
  const email = String(user?.email || '').toLowerCase();
  return config.checkoutMode === 'admin' && user?.email_verified === true && adminEmails.includes(email);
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
  const code = PREFIX + orderId;
  const query = new URLSearchParams({ amount: String(amount), addInfo: code, accountName: config.accountName });
  return {
    code, amount, bankCode: config.bankCode, bankName: 'MBBank', gateway: config.gateway,
    accountNumber: config.accountNumber, accountName: config.accountName,
    qrUrl: `https://img.vietqr.io/image/MB-${encodeURIComponent(config.accountNumber)}-compact2.png?${query}`,
  };
}

function queuePaidOrder(db, tx, orderRef, order, transferId, timestamp) {
  const paid = { paymentStatus: 'paid', paidAt: timestamp, paymentTransactionId: transferId, paymentReviewReason: null };
  if (!order.fulfillmentLines) {
    tx.update(orderRef, { ...paid, status: 'queued', queuedAt: timestamp });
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
      status: 'queued', biDone: 0, retryCount: 0, createdAt: timestamp, queuedAt: timestamp,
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
  const orderRef = code ? db.collection('orders').doc(code.slice(PREFIX.length)) : null;
  return db.runTransaction(async (tx) => {
    const receipt = await tx.get(receiptRef);
    if (receipt.exists) return { duplicate: true, status: receipt.data().status };
    const orderSnap = orderRef ? await tx.get(orderRef) : null;
    const order = orderSnap?.exists ? orderSnap.data() : null;
    const amount = payload.transferAmount;
    const account = String(payload.accountNumber || '').trim();
    const gateway = String(payload.gateway || '').trim().toLowerCase();
    let reason = null;
    if (payload.transferType !== 'in') reason = 'not_incoming';
    else if (account !== config.accountNumber || gateway !== config.gateway.toLowerCase()) reason = 'wrong_recipient';
    else if (!code) reason = 'missing_or_ambiguous_code';
    else if (!order) reason = 'order_not_found';
    else if (order.paymentMethod !== 'sepay' || order.payment?.code !== code) reason = 'wrong_payment_method';
    else if (order.payment.accountNumber !== account || order.payment.gateway?.toLowerCase() !== gateway) reason = 'wrong_order_recipient';
    else if (order.paymentStatus === 'paid') reason = 'order_already_paid';
    else if (order.status !== 'awaiting_payment') reason = 'order_not_payable';
    else if (!Number.isSafeInteger(amount) || amount <= 0 || amount !== order.amount || amount !== order.payment.amount) reason = 'amount_mismatch';
    const status = reason ? 'pending_review' : 'matched';
    tx.create(receiptRef, {
      provider: 'sepay', transactionId: payload.id, status, reason,
      orderId: order?.payment?.code === code ? orderRef.id : null, code,
      amount: Number.isFinite(amount) ? amount : null,
      expectedAmount: order?.amount ?? null, accountNumber: account.slice(0, 40),
      gateway: String(payload.gateway || '').slice(0, 80),
      transferType: String(payload.transferType || '').slice(0, 10),
      content: String(payload.content || '').slice(0, 1000),
      referenceCode: String(payload.referenceCode || '').slice(0, 200),
      transactionDate: String(payload.transactionDate || '').slice(0, 80),
      receivedAt: timestamp,
    });
    if (!reason) {
      queuePaidOrder(db, tx, orderRef, order, payload.id, timestamp);
    } else if (reason === 'amount_mismatch' && order.paymentStatus !== 'paid') {
      tx.update(orderRef, { paymentStatus: 'pending_review', paymentReviewReason: reason });
    }
    return { duplicate: false, status };
  });
}
module.exports = {
  getPaymentConfig, isReceiverConfigured, canCreateSepayOrder,
  verifySignature, paymentInstructions, recordTransfer,
};
