/**
 * Cloud Functions Entry Point
 *
 * Exports:
 * 1. api - Express HTTP function (handles all /api/* routes)
 * 2. processNewOrder - Firestore trigger when a new order is created
 */
const { onRequest } = require('firebase-functions/v2/https');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { initializeApp } = require('firebase-admin/app');
const express = require('express');
const cors = require('cors');
const config = require('./config');
const { requireAdminGoogleUser } = require('./middleware/firebaseAuth');

// Initialize Firebase Admin
initializeApp();

// =========================================
// 1. Express API (HTTP Cloud Function)
// =========================================

const app = express();

// Keep the public contract deliberately narrow so future fields added to the
// admin site_info document cannot accidentally expose private data.
const PUBLIC_SITE_INFO_KEYS = [
  'brandPrimary', 'brandAccent', 'brandDomain', 'brandSubtitle',
  'footerTitle', 'footerSubtitle', 'zaloUrl', 'supportHotline',
  'pageTitle',
];
const toPublicSiteInfo = (value) => PUBLIC_SITE_INFO_KEYS.reduce((result, key) => {
  if (value && value[key] !== undefined) {
    result[key] = typeof value[key] === 'string' ? value[key].trim() : value[key];
  }
  return result;
}, {});
const PUBLIC_PAYMENT_INFO_KEYS = [
  'bankCode', 'bankName', 'accountNumber', 'accountName',
  'transferPrefix',
];
const toPublicPaymentInfo = (value) => PUBLIC_PAYMENT_INFO_KEYS.reduce((result, key) => {
  if (value && value[key] !== undefined) result[key] = value[key];
  return result;
}, {});

// Middleware
app.set('trust proxy', 1);
const configuredOrigins = String(process.env.CORS_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const allowedOrigins = new Set([
  ...configuredOrigins,
  'https://chungsuclienquan.xyz',
  'https://www.chungsuclienquan.xyz',
  'https://www.tiencoder.tech',
  'https://tiencoder.tech',
  'https://chungsuclq-kappa.vercel.app',
]);
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
}));
app.use(express.json({ limit: '200kb' }));
app.use(express.urlencoded({ extended: true, limit: '200kb' }));

// Admin routes require a verified Firebase ID token from the Google allowlist.
const adminAuth = requireAdminGoogleUser(config);

// Public routes
app.use('/api/orders', require('./routes/orders'));

// The storefront only needs package definitions. Keep this narrow public
// endpoint separate from /api/settings, which also contains payment details
// and remains admin-protected.
app.get('/api/packages', async (_req, res) => {
  try {
    const { getFirestore } = require('firebase-admin/firestore');
    const doc = await getFirestore().collection('settings').doc('packages').get();
    const packages = doc.exists ? doc.data() : config.defaultPackages;
    const available = Object.entries(packages).filter(([id, pkg]) =>
      id !== '25_bi_le' && id !== 'test_the_lsr' && id !== 've_nhay' && pkg?.enabled !== false
      && Number.isSafeInteger(Number(pkg?.price)) && Number(pkg?.price) > 0);
    res.json({ packages: Object.fromEntries(available) });
  } catch (error) {
    console.error('[API] Get public packages error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Public branding/support settings. This intentionally reads only the
// site_info document and never includes payment_info or other admin settings.
app.get('/api/site-info', async (_req, res) => {
  try {
    const { getFirestore } = require('firebase-admin/firestore');
    const doc = await getFirestore().collection('settings').doc('site_info').get();
    res.json({ siteInfo: toPublicSiteInfo(doc.exists ? doc.data() : config.defaultSiteInfo) });
  } catch (error) {
    console.error('[API] Get public site info error:', error);
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/payment-info', async (_req, res) => {
  try {
    const { getFirestore } = require('firebase-admin/firestore');
    const doc = await getFirestore().collection('settings').doc('payment_info').get();
    res.json({ paymentInfo: doc.exists ? toPublicPaymentInfo(doc.data()) : null });
  } catch (error) {
    console.error('[API] Get public payment info error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Admin-protected routes
app.use('/api/accounts', adminAuth, require('./routes/accounts'));
app.use('/api/settings', adminAuth, require('./routes/settings'));
app.use('/api/admin/users', adminAuth, require('./routes/users'));

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: '1.0.0',
  });
});

// Admin dashboard stats
app.get('/api/admin/stats', adminAuth, async (req, res) => {
  try {
    const { getFirestore } = require('firebase-admin/firestore');
    const db = getFirestore();
    const accountPool = require('./services/accountPool');

    // Get order counts by status
    const ordersSnap = await db.collection('orders').get();
    const orderStats = {
      total: 0,
      queued: 0,
      processing: 0,
      completed: 0,
      failed: 0,
      partial: 0,
    };

    ordersSnap.docs.forEach((doc) => {
      const data = doc.data();
      orderStats.total++;
      if (orderStats[data.status] !== undefined) {
        orderStats[data.status]++;
      }
    });

    // Get account stats
    const accountStats = await accountPool.getStats();

    res.json({
      orders: orderStats,
      accounts: accountStats,
    });
  } catch (error) {
    console.error('[API] Admin stats error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Manual trigger to process queued orders (admin)
app.post('/api/admin/process', adminAuth, async (req, res) => {
  try {
    const { getFirestore } = require('firebase-admin/firestore');
    const { processOrder } = require('./services/orderProcessor');
    const db = getFirestore();

    // Process queued orders first, then resume the oldest partial order.
    const orders = db.collection('orders');
    let snap = await orders.where('status', '==', 'queued').orderBy('createdAt', 'asc').limit(1).get();
    if (snap.empty) snap = await orders.where('status', '==', 'partial').orderBy('createdAt', 'asc').limit(1).get();

    if (snap.empty) {
      return res.json({ message: 'No queued or resumable partial orders to process' });
    }

    const orderId = snap.docs[0].id;
    console.log(`[Admin] Manually processing order: ${orderId}`);

    // Process in background - respond immediately
    res.json({
      message: `Processing order ${orderId}`,
      orderId,
    });

    // Actually process (this will continue after response is sent)
    try {
      const result = await processOrder(orderId);
      console.log(`[Admin] Order ${orderId} result:`, result);
    } catch (err) {
      console.error(`[Admin] Order ${orderId} error:`, err);
    }
  } catch (error) {
    console.error('[API] Manual process error:', error);
    res.status(500).json({ error: error.message });
  }
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Error handler
app.use((err, req, res, _next) => {
  console.error('[API] Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// Export as Cloud Function (v2 - runs on Cloud Run)
exports.api = onRequest(
  {
    region: 'asia-southeast1', // Singapore - closest to Vietnam
    memory: '256MiB',
    timeoutSeconds: 60,
    cors: true,
  },
  app,
);

// =========================================
// 2. Firestore Trigger - Auto-process new orders
// =========================================

exports.processNewOrder = onDocumentCreated(
  {
    document: 'orders/{orderId}',
    region: 'asia-southeast1',
    memory: '2GiB', // Puppeteer needs more memory
    timeoutSeconds: 540, // 9 minutes max
  },
  async (event) => {
    const orderId = event.params.orderId;
    const data = event.data?.data();

    if (!data || data.status !== 'queued') {
      console.log(`[Trigger] Skipping order ${orderId} - status: ${data?.status}`);
      return;
    }

    console.log(`[Trigger] New order detected: ${orderId}`);

    try {
      const { processOrder } = require('./services/orderProcessor');
      const result = await processOrder(orderId);
      console.log(`[Trigger] Order ${orderId} result:`, result);
    } catch (error) {
      console.error(`[Trigger] Order ${orderId} error:`, error);
    }
  },
);
