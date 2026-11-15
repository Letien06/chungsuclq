/**
 * Express API Router - Orders
 */
const express = require('express');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const config = require('../config');
const { createOrder } = require('../services/createOrder');
const { PAUSED, readEventMode } = require('../services/eventMode');
const {
  requireFirebaseUser,
  requireAdminOrFirebaseUser,
} = require('../middleware/firebaseAuth');
const { orderRateLimit } = require('../middleware/orderRateLimit');

const router = express.Router();

function serializeOrder(order, isAdmin = false) {
  const { fulfillmentLines, fulfillmentMode, paymentTransactionId, modk8, stopRequestedBy, stopUnconfirmed,
    processingLeaseId, processingLeaseUntil, qvtoolBatchStarting, ...data } = order;
  const toIso = (value) => (value instanceof Date ? value : value?.toDate?.())?.toISOString() || null;
  return {
    ...data,
    ...(fulfillmentLines && { chungSucCodes: fulfillmentLines.map(line => line.chungSucCode) }),
    ...(isAdmin && paymentTransactionId && { paymentTransactionId }),
    ...(isAdmin && modk8 && { modk8 }),
    ...(isAdmin && fulfillmentMode && { fulfillmentMode }),
    ...(isAdmin && stopRequestedBy && { stopRequestedBy }),
    ...(isAdmin && stopUnconfirmed && { stopUnconfirmed }),
    createdAt: toIso(order.createdAt),
    completedAt: toIso(order.completedAt),
    paidAt: toIso(order.paidAt),
    ...(order.stoppedAt && { stoppedAt: toIso(order.stoppedAt) }),
    ...(order.stopRequestedAt && { stopRequestedAt: toIso(order.stopRequestedAt) }),
  };
}

/**
 * POST /api/orders
 * Create a new order
 * Body: { chungSucCode | chungSucCodes, packageId, quantity, paymentMethod, clientRequestId }
 */
function submitOrder(paymentMethod) {
  return async (req, res) => {
    try {
      if (req.body?.paymentMethod && req.body.paymentMethod !== paymentMethod) {
        return res.status(400).json({ error: 'Phương thức thanh toán không hợp lệ.' });
      }
      const result = await createOrder(getFirestore(), req.user, { ...req.body, paymentMethod }, FieldValue.serverTimestamp());
      const date = new Date();
      const order = result.duplicate ? result : {
        ...result,
        createdAt: date,
        paidAt: result.paymentStatus === 'paid' ? date : null,
      };
      res.set('Cache-Control', 'no-store').status(result.duplicate ? 200 : 201).json(serializeOrder(order));
    } catch (error) {
      console.error('[Orders] Create failed:', error.status || error.code || 'internal');
      res.status(error.status || 500).json({
        error: error.status ? error.message : 'Không thể tạo đơn. Vui lòng thử lại.',
        ...(error.publicCode && { code: error.publicCode }),
      });
    }
  };
}

router.post('/', requireFirebaseUser, orderRateLimit, submitOrder('balance'));
router.post('/sepay', requireFirebaseUser, orderRateLimit, submitOrder('sepay'));

/**
 * GET /api/orders/:id/logs
 * Get logs for an order. Keep this route before /:id so "logs" cannot be
 * interpreted as an order id.
 */
router.get('/:id/logs', requireAdminOrFirebaseUser(config), async (req, res) => {
  try {
    const db = getFirestore();
    const order = await db.collection('orders').doc(req.params.id).get();
    if (!order.exists) return res.status(404).json({ error: 'Order not found' });
    const orderData = order.data();
    if (!req.isAdmin && (!orderData.userId || orderData.userId !== req.user.uid)) {
      return res.status(403).json({ error: 'Bạn không có quyền xem log đơn hàng này.' });
    }
    const snap = await db.collection('order_logs')
      .where('orderId', '==', req.params.id)
      .orderBy('createdAt', 'desc')
      .get();
    const logs = snap.docs.map((doc) => {
      const data = doc.data();
      return { id: doc.id, ...data, createdAt: data.createdAt?.toDate?.()?.toISOString?.() || null };
    });
    res.json({ logs });
  } catch (error) {
    console.error('[API] Get order logs error:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/orders/:id
 * Get order status
 */
router.get('/:id', requireAdminOrFirebaseUser(config), async (req, res) => {
  try {
    const db = getFirestore();
    const doc = await db.collection('orders').doc(req.params.id).get();

    if (!doc.exists) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const data = doc.data();
    if (!req.isAdmin && data.userId && data.userId !== req.user.uid) {
      return res.status(403).json({ error: 'Bạn không có quyền xem đơn hàng này.' });
    }
    if (!req.isAdmin && !data.userId) {
      return res.status(403).json({ error: 'Đơn hàng cũ không có thông tin chủ sở hữu.' });
    }
    const orderingPaused = data.status === 'awaiting_payment' && data.paymentStatus === 'unpaid' && await readEventMode(db) === PAUSED;
    res.set('Cache-Control', 'no-store').json({ ...serializeOrder({ ...data, id: doc.id }, req.isAdmin), orderingPaused });
  } catch (error) {
    console.error('[API] Get order error:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/orders
 * List orders. Admins receive all orders; signed-in users receive only their
 * own orders.
 * Query: ?status=queued&limit=50
 */
router.get('/', requireAdminOrFirebaseUser(config), async (req, res) => {
  try {
    const db = getFirestore();
    const isAdmin = Boolean(req.isAdmin) && req.query.mine !== '1';
    const collection = db.collection('orders');
    const query = isAdmin ? collection : collection.where('userId', '==', req.user.uid);
    const limit = Math.max(1, Math.min(parseInt(req.query.limit, 10) || 50, 200));
    const snap = await query.orderBy('createdAt', 'desc').limit(limit).get();
    const orders = snap.docs
      .map(doc => serializeOrder({ ...doc.data(), id: doc.id }, isAdmin))
      .filter(order => !req.query.status || order.status === req.query.status);
    const canStopOrders = isAdmin && req.user.email_verified === true;
    res.set('Cache-Control', 'no-store').json({ orders, total: orders.length, ...(canStopOrders && { canStopOrders }) });
  } catch (error) {
    console.error('[API] List orders error:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
