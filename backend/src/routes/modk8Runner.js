const express = require('express');
const { getFirestore } = require('firebase-admin/firestore');
const { getBearerToken } = require('../middleware/firebaseAuth');
const { orderRateLimit } = require('../middleware/orderRateLimit');
const { claimModk8Order, authorizeModk8Purchase, reportModk8Purchase } = require('../services/modk8Automation');

const router = express.Router();
router.use(orderRateLimit);

function respond(operation) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const key = getBearerToken(req);
    if (!/^mk8_[A-Za-z0-9_-]{43}$/.test(key)) return res.status(401).json({ code: 'runner_unauthorized' });
    try {
      const id = req.params.id;
      if (id && !/^[A-F0-9]{8,20}(?:-[0-9]{1,3})?$/.test(id)) return res.status(404).json({ code: 'order_not_found' });
      res.json(await operation(getFirestore(), key, id, req.body));
    } catch (error) {
      if (!error.status) console.error('[MODK8 Runner] Request failed:', error.code || 'internal');
      res.status(error.status || 500).json({ code: error.status ? error.code : 'runner_unavailable' });
    }
  };
}

router.post('/claim', respond(async (db, key) => ({ order: await claimModk8Order(db, key) })));
router.post('/orders/:id/authorize', respond(authorizeModk8Purchase));
router.post('/orders/:id/outcome', respond(reportModk8Purchase));

module.exports = router;
