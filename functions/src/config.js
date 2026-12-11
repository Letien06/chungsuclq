/**
 * Configuration constants for the backend
 */
const config = {
  // QVTool API settings. Keep the key in the deployment environment only.
  qvtool: {
    baseUrl: process.env.QVTOOL_API_URL || 'https://aov.qvtool.com/api/v1',
    apiKey: process.env.QVTOOL_API_KEY || '',
    resultPollInterval: Number(process.env.QVTOOL_POLL_INTERVAL || 5000),
    resultTimeout: Number(process.env.QVTOOL_RESULT_TIMEOUT || 540000),
  },

  // Legacy SieuCap5s settings (kept only for backward compatibility)
  sieucap5s: {
    baseUrl: 'https://sieucap5s.com',
    toolUrl: process.env.SIEUCAP5S_TOOL_URL ||
      'https://sieucap5s.com/services/tool/nhap-ma-qua-tang-sk-the-lsr.aspx',
    username: process.env.SIEUCAP5S_USERNAME || '',
    password: process.env.SIEUCAP5S_PASSWORD || '',
    // Max accounts per batch (sieucap5s warns: don't open >2 tabs)
    maxAccountsPerBatch: 20,
    // Timeout waiting for tool results (ms)
    resultTimeout: 120000, // 2 minutes
    // Poll interval for checking results (ms)
    resultPollInterval: 2000, // 2 seconds
  },

  // Package definitions
  // Admin can change these via settings API
  defaultPackages: {
    ruong_ss: {
      id: 'ruong_ss',
      name: 'Rương SS',
      price: 30000,
      accRequired: 5,
      biPerAcc: 38,
      totalBi: 190,
    },
    full_ruong: {
      id: 'full_ruong',
      name: 'Full 3 Rương',
      price: 50000,
      accRequired: 9,
      biPerAcc: 38,
      totalBi: 340,
    },
  },

  // Public branding and customer support contact information.
  // Keep this separate from paymentInfo because it is safe for the storefront.
  defaultSiteInfo: {
    brandPrimary: 'CHUNGSUC',
    brandAccent: 'LIENQUAN',
    brandDomain: '.XYZ',
    brandSubtitle: 'SỰ KIỆN CHUNG SỨC • UY TÍN • SIÊU TỐC',
    footerTitle: 'CHUNGSUCLIENQUAN.XYZ',
    footerSubtitle: 'Hệ Thống Cày Tự Động Siêu Tốc',
    pageTitle: 'CHUNGSUCLIENQUAN.XYZ - Dịch Vụ Cày Chung Sức Liên Quân Tự Động Siêu Tốc',
    zaloUrl: '',
    supportHotline: '',
  },

  // Admin
  defaultPaymentInfo: {
    bankCode: 'MB',
    bankName: 'MB BANK (Ngân hàng Quân Đội)',
    accountNumber: '',
    accountName: '',
    transferPrefix: 'UNGHO',
  },
  // Never fall back to a published/default password in production.
  adminPassword: process.env.ADMIN_PASSWORD || '',
  adminGoogleEmails: String(process.env.ADMIN_GOOGLE_EMAILS || 'letiendk06@gmail.com')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean),

  // Worker account cooldown (ms) - 24 hours default
  accountCooldownMs: 24 * 60 * 60 * 1000,
  accountClaimTimeoutMs: Number(process.env.ACCOUNT_CLAIM_TIMEOUT_MS || 15 * 60 * 1000),
  maxOrderBatches: Number(process.env.MAX_ORDER_BATCHES || 20),
  maxOrderAccounts: Number(process.env.MAX_ORDER_ACCOUNTS || 100),

  // Order processing
  maxRetries: 3,
  retryDelayMs: 30000, // 30 seconds
};

// Match the package IDs used by the React storefront. These aliases keep
// Cloud Functions safe when Firestore settings have not been initialized yet.
config.defaultPackages.ruong_skin_ss = { ...config.defaultPackages.ruong_ss, id: 'ruong_skin_ss' };
config.defaultPackages.full_3_ruong = { ...config.defaultPackages.full_ruong, id: 'full_3_ruong' };
config.defaultPackages['25_bi_le'] = { ...config.defaultPackages.ruong_ss, id: '25_bi_le', totalBi: 38, accRequired: 1 };
config.defaultPackages.goi_san_sss = { ...config.defaultPackages.full_ruong, id: 'goi_san_sss', totalBi: 760, accRequired: 20 };
config.defaultPackages.goi_san_sss_vip = { ...config.defaultPackages.full_ruong, id: 'goi_san_sss_vip', totalBi: 1520, accRequired: 40 };
config.defaultPackages.goi_san_sss_svip = { ...config.defaultPackages.full_ruong, id: 'goi_san_sss_svip', totalBi: 3040, accRequired: 80 };

module.exports = config;
