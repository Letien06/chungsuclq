const express = require('express');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getBearerToken, requireFirebaseUser, requireAdminGoogleUser } = require('../middleware/firebaseAuth');
const { orderRateLimit } = require('../middleware/orderRateLimit');
const config = require('../config');
const {
  getPaymentConfig, isReceiverConfigured, canCreateSepayOrder, canCreateTopUp, verifySignature, recordTransfer, WALLET_TOPUPS,
} = require('../services/sepay');
const { TOP_UP_AMOUNTS, createTopUp, toPublicTopUp } = require('../services/walletTopups');
const { PAUSED, readEventMode } = require('../services/eventMode');
const router = express.Router();

router.get('/config', async (req, res) => {
  const paymentConfig = getPaymentConfig();
  const token = getBearerToken(req);
  let user = null;
  if (token && [paymentConfig.checkoutMode, paymentConfig.topUpMode].includes('admin') && isReceiverConfigured(paymentConfig)) {
    try { user = await getAuth().verifyIdToken(token); }
    catch { /* Preview is available only to verified administrators. */ }
  }
  let enabled = canCreateSepayOrder(paymentConfig, user, config.adminGoogleEmails);
  if (enabled) {
    try { enabled = await readEventMode(getFirestore()) !== PAUSED; }
    catch { enabled = false; }
  }
  res.set('Cache-Control', 'no-store').json({
    enabled,
    topUp: { enabled: canCreateTopUp(paymentConfig, user, config.adminGoogleEmails), amounts: TOP_UP_AMOUNTS },
  });
});

router.post('/topups', requireFirebaseUser, orderRateLimit, express.json({ limit: '4kb' }), async (req, res) => {
  try {
    const entry = await createTopUp(getFirestore(), req.user, req.body, getPaymentConfig(), FieldValue.serverTimestamp());
    res.set('Cache-Control', 'no-store').status(entry.duplicate ? 200 : 201).json(toPublicTopUp(entry.id, entry));
  } catch (error) {
    if (!error.status) console.error('[SePay] Could not create top-up:', error.code || 'internal');
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Chưa tạo được mã QR. Vui lòng thử lại.' });
  }
});

router.get('/topups', requireFirebaseUser, async (req, res) => {
  try {
    const snapshot = await getFirestore().collection(WALLET_TOPUPS)
      .where('userId', '==', req.user.uid)
      .orderBy('createdAt', 'desc').limit(10).get();
    res.set('Cache-Control', 'no-store').json({
      topUps: snapshot.docs.map(doc => toPublicTopUp(doc.id, doc.data())),
    });
  } catch {
    res.status(500).json({ error: 'Chưa tải được lịch sử nạp tiền.' });
  }
});

router.get('/topups/:id', requireFirebaseUser, async (req, res) => {
  const { id } = req.params;
  if (!/^[A-F0-9]{20}$/.test(id)) return res.status(404).json({ error: 'Không tìm thấy khoản nạp.' });
  try {
    const snapshot = await getFirestore().collection(WALLET_TOPUPS).doc(id).get();
    const topUp = snapshot.data();
    if (topUp?.userId !== req.user.uid) return res.status(404).json({ error: 'Không tìm thấy khoản nạp.' });
    return res.set('Cache-Control', 'no-store').json(toPublicTopUp(id, topUp));
  } catch {
    return res.status(500).json({ error: 'Chưa cập nhật được khoản nạp.' });
  }
});

router.post('/sepay/webhook', express.raw({ type: 'application/json', limit: '32kb', inflate: false }), async (req, res) => {
  const paymentConfig = getPaymentConfig();
  if (!isReceiverConfigured(paymentConfig)) return res.status(503).json({ success: false });
  if (!req.is('application/json')) return res.status(415).json({ success: false });
  const rawBody = req.body;
  if (!verifySignature(rawBody, req.headers, paymentConfig.secret)) return res.status(401).json({ success: false });
  let payload;
  try { payload = JSON.parse(rawBody.toString('utf8')); }
  catch { return res.status(400).json({ success: false }); }
  // SePay's dashboard connection test may use ID 0. Acknowledge the signed
  // test without writing a receipt or touching an order.
  if (payload?.id === 0) return res.status(201).json({ success: true, status: 'test_received' });
  try {
    const result = await recordTransfer(getFirestore(), payload, paymentConfig, FieldValue.serverTimestamp());
    return res.status(201).json({ success: true, ...result });
  } catch (error) {
    console.error('[SePay] Receipt could not be committed:', error.code || error.status || 'internal');
    return res.status(error.status || 500).json({ success: false });
  }
});

// Keep malformed bodies and payment details out of application error logs.
router.use((err, _req, res, _next) => {
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  res.status(status).json({ success: false });
});

router.get('/transactions', requireAdminGoogleUser(config), async (req, res) => {
  if (req.user.email_verified !== true) return res.status(403).json({ error: 'Email quản trị chưa được xác minh.' });
  try {
    let query = getFirestore().collection('payment_transactions').orderBy('receivedAt', 'desc');
    const cursor = String(req.query.cursor || '');
    if (cursor) {
      if (!/^sepay_\d+$/.test(cursor)) return res.status(400).json({ error: 'Cursor không hợp lệ.' });
      const last = await getFirestore().collection('payment_transactions').doc(cursor).get();
      if (!last.exists) return res.status(400).json({ error: 'Cursor không tồn tại.' });
      query = query.startAfter(last);
    }
    const snap = await query.limit(51).get();
    const docs = snap.docs.slice(0, 50);
    res.set('Cache-Control', 'no-store').json({
      transactions: docs.map(doc => ({ id: doc.id, ...doc.data(), receivedAt: doc.data().receivedAt?.toDate?.()?.toISOString() || null })),
      nextCursor: snap.size > 50 ? docs.at(-1).id : null,
    });
  } catch { res.status(500).json({ error: 'Không tải được giao dịch SePay.' }); }
});
module.exports = router;
