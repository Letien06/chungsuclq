const buckets = new Map();
const WINDOW_MS = 60 * 1000;
const MAX_REQUESTS = 30;
const MAX_BUCKETS = 5000;

function pruneExpiredBuckets(now) {
  for (const [k, b] of buckets.entries()) {
    if (now - b.startedAt >= WINDOW_MS) {
      buckets.delete(k);
    }
  }
}

function orderRateLimit(req, res, next) {
  const key = req.user?.uid || req.ip || 'unknown';
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || now - bucket.startedAt >= WINDOW_MS) {
    if (buckets.size >= MAX_BUCKETS) {
      pruneExpiredBuckets(now);
    }
    buckets.set(key, { startedAt: now, count: 1 });
    return next();
  }
  if (bucket.count >= MAX_REQUESTS) {
    return res.status(429).json({ error: 'Bạn gửi quá nhiều đơn trong một phút. Vui lòng thử lại sau.' });
  }
  bucket.count += 1;
  return next();
}

module.exports = { orderRateLimit };
