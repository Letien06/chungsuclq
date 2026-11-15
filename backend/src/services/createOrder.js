const crypto = require('node:crypto');
const { normalizeChungSucCode } = require('./chungSucCode');
const config = require('../config');
const { getPaymentConfig, canCreateSepayOrder, paymentInstructions } = require('./sepay');
const { TICKET_PACKAGE_ID, MIN_TICKETS, MAX_TICKETS, alignPackage, isPackageForSale } = require('./packageCatalog');
const { PAUSED, orderPausedMessage, readEventMode, supportsPackage, paidOrderQueueFields } = require('./eventMode');

function fail(message, status = 400, publicCode) {
  const error = new Error(message);
  error.status = status;
  error.publicCode = publicCode;
  throw error;
}

async function createOrder(db, user, input, timestamp, paymentConfig = getPaymentConfig()) {
  if (!input || typeof input !== 'object') fail('Dữ liệu đặt hàng không hợp lệ.');
  const paymentMethod = input.paymentMethod || 'balance';
  if (!['balance', 'sepay'].includes(paymentMethod)) fail('Phương thức thanh toán không hợp lệ.');
  const { packageId } = input;
  if (typeof packageId !== 'string' || !packageId.trim() || packageId.length > 150) fail('Gói không hợp lệ.');
  const bulk = input.chungSucCodes !== undefined;
  if (bulk && (paymentMethod !== 'sepay' || !Array.isArray(input.chungSucCodes))) fail('Danh sách mã mời không hợp lệ.');
  const codes = bulk ? input.chungSucCodes : [input.chungSucCode];
  if (codes.length < 1 || codes.length > 100) fail('Mỗi đơn hỗ trợ từ 1 đến 100 mã mời.');
  const normalizedCodes = codes.map(normalizeChungSucCode);
  if (normalizedCodes.includes(null)) fail('Mã Chung Sức phải có đúng 10 ký tự chữ/số.');
  if (new Set(normalizedCodes).size !== normalizedCodes.length) fail('Danh sách có mã mời trùng.');

  const quantity = bulk ? normalizedCodes.length : Number(input.quantity ?? 1);
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) fail('Số lượng phải từ 1 đến 100.');
  const customTickets = packageId === TICKET_PACKAGE_ID;
  const ticketsPerCode = customTickets ? input.ticketsPerCode : null;
  if (customTickets && ((!bulk && quantity !== 1)
    || !Number.isSafeInteger(ticketsPerCode) || ticketsPerCode < MIN_TICKETS || ticketsPerCode > MAX_TICKETS)) {
    fail('Gói Vé Nhảy nhận từ 1.000 đến 38.000 vé cho mỗi mã mời.');
  }
  const requestId = typeof input.clientRequestId === 'string' ? input.clientRequestId.trim().slice(0, 120) : '';
  if (paymentMethod === 'sepay' && !requestId) fail('Thiếu mã yêu cầu đặt hàng hợp lệ.');
  const requestKey = requestId && crypto.createHash('sha256').update(JSON.stringify([user.uid, requestId])).digest('hex');
  const requestRef = requestKey ? db.collection('order_requests').doc(requestKey) : null;
  const fingerprint = JSON.stringify([normalizedCodes, packageId, quantity, paymentMethod, ...(customTickets ? [ticketsPerCode] : [])]);
  const orderRef = db.collection('orders').doc(crypto.randomBytes(10).toString('hex').toUpperCase());
  const balanceRef = db.collection('user_balances').doc(user.uid);
  return db.runTransaction(async tx => {
    const previous = requestRef ? await tx.get(requestRef) : null;
    if (previous?.exists) {
      if (previous.data().fingerprint !== fingerprint) fail('Mã yêu cầu đã dùng cho đơn khác.', 409);
      const order = await tx.get(db.collection('orders').doc(previous.data().orderId));
      if (!order.exists) fail('Không tìm thấy đơn đã tạo.', 409);
      return { success: true, duplicate: true, orderId: order.id, ...order.data(), balanceAfter: null };
    }
    const mode = await readEventMode(db, tx);
    if (mode === PAUSED) fail(orderPausedMessage, 409, 'event_paused');
    if (paymentMethod === 'sepay' && !canCreateSepayOrder(paymentConfig, user, config.adminGoogleEmails)) {
      fail('Chuyển khoản SePay chưa mở cho tài khoản này.', 503);
    }
    const packages = await tx.get(db.collection('settings').doc('packages'));
    // Checkout requires Admin's real catalogue. Preserve the existing wallet
    // defaults for installations where the settings document has never been set.
    const catalogue = packages.exists ? packages.data() : (paymentMethod === 'sepay' ? {} : config.defaultPackages);
    const storedPackage = Object.hasOwn(catalogue, packageId) ? catalogue[packageId] : null;
    if (!isPackageForSale(packageId, storedPackage)) fail('Gói dịch vụ đã ngừng bán. Vui lòng tải lại trang.');
    if (!supportsPackage(mode, packageId)) fail('Gói này chưa hỗ trợ nguồn chạy hiện tại. Vui lòng chọn gói khác.', 409, 'event_package_unavailable');
    const pkg = alignPackage(packageId, storedPackage);
    const basePrice = Number(pkg.price);
    const configuredBiPerAcc = Number(pkg.biPerAcc);
    const unitPrice = customTickets ? Math.ceil(basePrice * ticketsPerCode / MIN_TICKETS) : basePrice;
    const unitBi = customTickets ? ticketsPerCode : Number(pkg.totalBi ?? pkg.bi);
    const unitAccounts = customTickets ? Math.ceil(unitBi / (configuredBiPerAcc || 38)) : Number(pkg.accRequired);
    if (pkg.price === null || !Number.isSafeInteger(basePrice) || basePrice < 0
      || (customTickets && !Number.isSafeInteger(basePrice * ticketsPerCode))
      || !Number.isSafeInteger(unitPrice) || unitPrice < 0
      || !Number.isSafeInteger(unitBi) || unitBi <= 0 || !Number.isSafeInteger(unitBi * quantity)
      || !Number.isSafeInteger(unitAccounts) || unitAccounts < 1 || !Number.isSafeInteger(unitAccounts * quantity)) {
      fail('Cấu hình gói chưa hợp lệ, liên hệ quản trị viên.', 409);
    }
    const amount = unitPrice * quantity;
    if (!Number.isSafeInteger(amount)) fail('Tổng tiền vượt giới hạn.');
    const needsTransfer = paymentMethod === 'sepay';
    if (needsTransfer && amount === 0) fail('Hãy chọn đặt gói miễn phí từ trang dịch vụ.');
    let balanceAfter = null;
    if (paymentMethod === 'balance') {
      const balance = await tx.get(balanceRef);
      const current = Number(balance.exists ? balance.data().balance || 0 : 0);
      if (!Number.isSafeInteger(current) || current < amount) fail('Số dư không đủ. Hãy chọn chuyển khoản SePay.', 402);
      balanceAfter = current - amount;
      if (amount > 0) tx.set(balanceRef, { balance: balanceAfter, email: user.email || null, updatedAt: new Date().toISOString() }, { merge: true });
    }
    const biPerAcc = configuredBiPerAcc > 0 ? configuredBiPerAcc : Math.ceil(unitBi / unitAccounts);
    const order = {
      chungSucCode: normalizedCodes.length === 1 ? normalizedCodes[0] : null,
      packageId, packageName: String(pkg.name || packageId),
      quantity, unitPrice, amount, clientRequestId: requestId || null, userId: user.uid,
      ...(customTickets && { ticketsPerCode }),
      userEmail: user.email || null, customerName: String(user.name || user.email || 'Khách hàng').slice(0, 80),
      accRequired: unitAccounts * quantity, biPerAcc,
      biTarget: unitBi * quantity, biDone: 0, retryCount: 0,
      paymentMethod: amount === 0 ? 'free' : paymentMethod,
      paymentStatus: needsTransfer ? 'unpaid' : 'paid',
      payment: needsTransfer ? paymentInstructions(orderRef.id, amount, paymentConfig) : null,
      fulfillmentMode: mode,
      ...(needsTransfer ? { status: 'awaiting_payment' } : paidOrderQueueFields(mode, timestamp)),
      paidAt: needsTransfer ? null : timestamp, createdAt: timestamp, completedAt: null, error: null,
    };
    if (normalizedCodes.length > 1) {
      order.fulfillmentLines = normalizedCodes.map(chungSucCode => ({
        chungSucCode, quantity: 1, amount: unitPrice, biTarget: unitBi, accRequired: unitAccounts, biPerAcc,
      }));
    }
    tx.create(orderRef, order);
    if (requestRef) tx.create(requestRef, { orderId: orderRef.id, fingerprint, createdAt: timestamp });
    return { success: true, orderId: orderRef.id, ...order, balanceAfter };
  });
}
module.exports = { createOrder };
