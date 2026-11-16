/**
 * Express API Router - Accounts (Admin)
 */
const express = require('express');
const { pipeline } = require('node:stream/promises');
const accountPool = require('../services/accountPool');

const router = express.Router();

function verifiedInventory(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  if (!req.isAdmin || req.user?.email_verified !== true) {
    return res.status(403).json({ error: 'Cần tài khoản quản trị đã xác minh để xem kho ACC.' });
  }
  next();
}

router.get('/inventory', verifiedInventory, async (req, res) => {
  const { cursor } = req.query;
  if (cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > 512 || cursor.includes('/'))) {
    return res.status(400).json({ error: 'Trang danh sách ACC không hợp lệ.' });
  }
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
  try {
    res.json(await accountPool.listInventory({ limit, cursor }));
  } catch (error) {
    console.error('[Accounts] Could not list inventory:', error.code || 'internal');
    res.status(500).json({ error: 'Chưa tải được danh sách kho ACC.' });
  }
});

router.get('/export', verifiedInventory, async (_req, res) => {
  res.attachment('danh-sach-kho-acc.txt').type('text/plain; charset=utf-8');
  try {
    await pipeline(accountPool.exportInventory(), res);
  } catch (error) {
    if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('[Accounts] Could not export inventory:', error.code || 'internal');
  }
});

/**
 * GET /api/accounts/stats
 * Get account pool statistics
 */
router.get('/stats', async (req, res) => {
  try {
    const stats = await accountPool.getStats();
    res.json(stats);
  } catch (error) {
    console.error('[API] Account stats error:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/accounts/import
 * Import accounts from text
 * Body: { text: "acc1|pass1\nacc2|pass2\n..." }
 */
router.post('/import', async (req, res) => {
  try {
    const { text } = req.body;

    if (!text || !text.trim()) {
      return res.status(400).json({ error: 'Missing account text' });
    }

    const result = await accountPool.importAccounts(text);

    console.log(`[API] Imported accounts: ${result.imported} new, ${result.duplicates} dupes, ${result.errors} errors`);

    res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error('[API] Import accounts error:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * DELETE /api/accounts/:id
 * Delete a single account
 */
router.delete('/:id', async (req, res) => {
  try {
    await accountPool.deleteAccount(req.params.id);
    res.json({ success: true });
  } catch (error) {
    console.error('[API] Delete account error:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * DELETE /api/accounts/dead/purge
 * Purge all dead accounts
 */
router.delete('/dead/purge', async (req, res) => {
  try {
    const count = await accountPool.purgeDeadAccounts();
    res.json({ success: true, purged: count });
  } catch (error) {
    console.error('[API] Purge dead accounts error:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
