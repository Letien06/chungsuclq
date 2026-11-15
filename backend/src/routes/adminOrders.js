const express = require('express');
const { getFirestore } = require('firebase-admin/firestore');
const { requestOrderStop } = require('../services/orderStop');

const router = express.Router();

router.post('/:id/stop', async (req, res) => {
  if (req.user.email_verified !== true) return res.status(403).json({ error: 'Email quản trị chưa được xác minh.' });
  const { id } = req.params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return res.status(404).json({ error: 'Không tìm thấy đơn.' });
  try {
    const order = await requestOrderStop(getFirestore(), id, req.user.uid);
    if (!order) return res.status(404).json({ error: 'Không tìm thấy đơn.' });
    if (order.conflict) return res.status(409).json({ error: 'Đơn hiện tại không thể dừng.' });
    res.set('Cache-Control', 'no-store').status(order.status === 'stopped' ? 200 : 202).json({ order });
  } catch (error) {
    console.error('[Orders] Stop request failed:', error.code || 'internal');
    res.status(500).json({ error: 'Chưa gửi được yêu cầu dừng đơn. Hãy thử lại.' });
  }
});

module.exports = router;
