/**
 * Standalone Backend Server
 * Deploy on Render.com (FREE tier)
 * Uses Firebase Admin SDK to access Firestore (FREE Spark plan)
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const { initializeApp, cert, applicationDefault } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const config = require('./config');
const { requireAdminGoogleUser } = require('./middleware/firebaseAuth');
const { startOrderWorker, findNextOrder } = require('./services/orderWorker');
const { publicPackages, initializeModk8Catalogue } = require('./services/packageCatalog');
const { PAUSED, readEventMode, supportsPackage } = require('./services/eventMode');
const { requireFirebaseUser } = require('./middleware/firebaseAuth');

// Initialize Firebase Admin SDK
const serviceAccountPath = path.join(__dirname, '..', 'data', 'serviceAccountKey.json');
try {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    // Parse JSON from env var (for Render.com deployment)
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    initializeApp({ credential: cert(serviceAccount) });
    console.log('[Firebase] Init via env var');
  } else if (fs.existsSync(serviceAccountPath)) {
    // Use local file (for development)
    const serviceAccount = require(serviceAccountPath);
    initializeApp({ credential: cert(serviceAccount) });
    console.log('[Firebase] Init via serviceAccountKey.json');
  } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    initializeApp({ credential: applicationDefault() });
    console.log('[Firebase] Init via GOOGLE_APPLICATION_CREDENTIALS');
  } else {
    // Fallback
    initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID || 'chungsuclq-auto' });
    console.log('[Firebase] Init via project ID only (limited access)');
  }
} catch (error) {
  console.error('[Firebase] Init error:', error.message);
  process.exit(1);
}

// Create Express app
const app = express();
app.set('trust proxy', 1);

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
// Keep the API usable from the deployed storefront domains while still
// allowing a custom origin list for local/staging environments.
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
    // Requests without an Origin header (curl, server-to-server, health
    // checks) are safe to allow and do not need a CORS response header.
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
}));
// Mount before JSON parsing so the SePay signature is checked against the original bytes.
app.use('/api/payments', require('./routes/payments'));
app.use(express.json({ limit: '200kb' }));
app.use(express.urlencoded({ extended: true, limit: '200kb' }));

// Request logging
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// Admin routes require a verified Firebase ID token from the Google allowlist.
const adminAuth = requireAdminGoogleUser(config);

// Retry the one-time catalogue rollout on the next request if Firestore was unavailable.
let catalogueReady;
function prepareCatalogue() {
  catalogueReady ??= initializeModk8Catalogue(getFirestore(), config.defaultPackages).catch(error => {
    catalogueReady = undefined;
    throw error;
  });
  return catalogueReady;
}

async function requireCatalogue(_req, res, next) {
  try {
    await prepareCatalogue();
    next();
  } catch (error) {
    console.error('[Catalogue] MODK8 rollout pending:', error.code || 'internal');
    res.status(503).json({ error: 'Danh sách gói đang được cập nhật. Vui lòng thử lại.' });
  }
}

// ==========================================
// Routes
// ==========================================

// Public routes
app.use('/api/orders', require('./routes/orders'));

// The storefront only needs package definitions. Keep this narrow public
// endpoint separate from /api/settings, which also contains payment details
// and remains admin-protected.
app.get('/api/packages', requireCatalogue, async (_req, res) => {
  try {
    const db = getFirestore();
    const [doc, mode] = await Promise.all([db.collection('settings').doc('packages').get(), readEventMode(db)]);
    const products = publicPackages(doc.exists ? doc.data() : config.defaultPackages);
    const packages = Object.fromEntries(Object.entries(products).filter(([id]) => supportsPackage(mode, id)));
    res.set('Cache-Control', 'no-store').json({ packages, orderingPaused: mode === PAUSED });
  } catch (error) {
    console.error('[API] Get public packages error:', error);
    res.status(500).json({ error: 'Không thể tải danh sách gói dịch vụ.' });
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
    res.status(500).json({ error: 'Không thể tải thông tin cấu hình trang.' });
  }
});

// Customers need these fields to pay. Return only the payment instructions;
// admin-only settings and credentials never leave the protected endpoint.
app.get('/api/payment-info', async (_req, res) => {
  try {
    const { getFirestore } = require('firebase-admin/firestore');
    const doc = await getFirestore().collection('settings').doc('payment_info').get();
    res.json({ paymentInfo: doc.exists ? toPublicPaymentInfo(doc.data()) : null });
  } catch (error) {
    console.error('[API] Get public payment info error:', error);
    res.status(500).json({ error: 'Không thể tải thông tin thanh toán.' });
  }
});

// Admin-protected routes
app.use('/api/accounts', adminAuth, require('./routes/accounts'));
app.use('/api/settings', adminAuth, requireCatalogue, require('./routes/settings'));
app.use('/api/admin/users', adminAuth, require('./routes/users'));
app.use('/api/admin/modk8', adminAuth, require('./routes/modk8'));
app.use('/api/workers/modk8', require('./routes/modk8Runner'));
app.use('/api/admin/orders', adminAuth, require('./routes/adminOrders'));
app.use('/api/admin/event-mode', adminAuth, require('./routes/eventMode'));
// Compatibility alias for older admin builds that used the shorter path.
app.use('/api/users', adminAuth, require('./routes/users'));

app.get('/api/account/balance', requireFirebaseUser, async (req, res) => {
  try {
    const snap = await require('firebase-admin/firestore').getFirestore()
      .collection('user_balances').doc(req.user.uid).get();
    res.set('Cache-Control', 'no-store').json({ balance: Number(snap.exists ? snap.data().balance || 0 : 0) });
  } catch (error) {
    console.error('[API] Get account balance error:', error);
    res.status(500).json({ error: 'Không thể tải số dư tài khoản.' });
  }
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: '1.0.1-users-route',
    project: process.env.FIREBASE_PROJECT_ID || 'chungsuclq-auto',
  });
});

// Admin dashboard stats
app.get('/api/admin/stats', adminAuth, async (req, res) => {
  try {
    const { getFirestore } = require('firebase-admin/firestore');
    const db = getFirestore();
    const accountPool = require('./services/accountPool');

    const ordersSnap = await db.collection('orders').get();
    const orderStats = { total: 0, awaiting_payment: 0, awaiting_stock: 0, awaiting_provider: 0, provider_processing: 0, provider_stopping: 0, queued: 0, processing: 0, stopping: 0, stopped: 0, completed: 0, failed: 0, partial: 0 };
    ordersSnap.docs.forEach((doc) => {
      const data = doc.data();
      if (data.status === 'submitted') return; // Bulk items are counted as their individual fulfillment jobs.
      orderStats.total++;
      if (orderStats[data.status] !== undefined) orderStats[data.status]++;
    });

    const accountStats = await accountPool.getStats();

    res.json({ orders: orderStats, accounts: accountStats });
  } catch (error) {
    console.error('[API] Admin stats error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Manual trigger to process queued orders (admin)
app.post('/api/admin/process', adminAuth, async (req, res) => {
  try {
    const { processOrder } = require('./services/orderProcessor');
    const next = await findNextOrder();
    if (!next) {
      return res.json({ message: 'Hiện chưa có đơn đủ điều kiện để chạy.' });
    }

    const orderId = next.id;
    console.log(`[Admin] Processing order: ${orderId}`);

    // Respond immediately, process in background
    res.json({ message: `Processing order ${orderId}`, orderId });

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

// ==========================================
// Start Server
// ==========================================
const PORT = process.env.PORT || 3001;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🚀 Backend server running on port ${PORT}`);
  console.log(`   Health: http://localhost:${PORT}/api/health`);
  console.log(`   Project: ${process.env.FIREBASE_PROJECT_ID || 'chungsuclq-auto'}\n`);
  startOrderWorker();
});
