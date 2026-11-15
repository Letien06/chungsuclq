const express = require('express');
const { getFirestore } = require('firebase-admin/firestore');
const { listModk8Orders, updateModk8Order } = require('../services/modk8Handoff');

const router = express.Router();
router.use((req, res, next) => {
  if (req.user.email_verified !== true) return res.status(403).json({ error: 'Email quản trị chưa được xác minh.' });
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/orders', async (_req, res) => {
  try {
    res.json({ orders: await listModk8Orders(getFirestore()) });
  } catch (error) {
    console.error('[MODK8] Unable to list handoffs:', error.code || 'internal');
    res.status(500).json({ error: 'Không tải được đơn MODK8.' });
  }
});

router.patch('/orders/:id', async (req, res) => {
  const { id } = req.params;
  if (!/^[A-F0-9]{8,20}(?:-\d{1,3})?$/.test(id)) {
    return res.status(404).json({ error: 'Không tìm thấy đơn.' });
  }
  try {
    const order = await updateModk8Order(getFirestore(), id, req.body, req.user);
    res.json({ order });
  } catch (error) {
    if (!error.status) console.error('[MODK8] Unable to update handoff:', error.code || 'internal');
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Không cập nhật được đơn MODK8.' });
  }
});

module.exports = router;
