const express = require('express');
const { getFirestore } = require('firebase-admin/firestore');
const { selectableModes, readEventMode, setEventMode } = require('../services/eventMode');

const router = express.Router();
router.use((req, res, next) => {
  if (req.user.email_verified !== true) return res.status(403).json({ error: 'Email quản trị chưa được xác minh.' });
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/', async (_req, res) => {
  try {
    res.json({ mode: await readEventMode(getFirestore()) });
  } catch (error) {
    console.error('[Event] Unable to read mode:', error.code || 'internal');
    res.status(500).json({ error: 'Chưa tải được cấu hình chạy sự kiện.' });
  }
});

router.put('/', async (req, res) => {
  const mode = req.body?.mode;
  if (!selectableModes.has(mode)) return res.status(400).json({ error: 'Chế độ chạy không hợp lệ.' });
  try {
    await setEventMode(getFirestore(), mode, req.user.uid);
    res.json({ mode });
  } catch (error) {
    console.error('[Event] Unable to write mode:', error.code || 'internal');
    res.status(500).json({ error: 'Chưa lưu được cấu hình chạy sự kiện.' });
  }
});

module.exports = router;
