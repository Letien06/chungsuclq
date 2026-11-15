const { createHash, randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const { FieldValue } = require('firebase-admin/firestore');
const { normalizeChungSucCode } = require('./chungSucCode');
const { MIN_TICKETS, MAX_TICKETS, usesModk8Fallback } = require('./packageCatalog');

const PREPARE_WINDOW_MS = 90000;
const SUBMIT_WINDOW_MS = 45000;
const reasons = new Set(['unsupported_quantity', 'invalid_amount', 'form_unavailable', 'existing_code',
  'price_limit', 'quote_changed', 'confirmation_required', 'unverified_submission']);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const configRef = db => db.collection('settings').doc('modk8_automation');

function fail(code, status) {
  throw Object.assign(new Error(code), { code, status });
}

async function readRunnerSettings(db) {
  const data = (await configRef(db).get()).data();
  return { enabled: Boolean(data?.keyHash), maxCost: data?.maxCost ?? null };
}

async function pairRunner(db, adminId, maxCost) {
  if (!Number.isSafeInteger(maxCost) || maxCost <= 0) fail('invalid_limit', 400);
  const key = `mk8_${randomBytes(32).toString('base64url')}`;
  await configRef(db).set({ keyHash: sha256(key), maxCost, updatedBy: adminId, updatedAt: FieldValue.serverTimestamp() });
  return { enabled: true, maxCost, key };
}

async function disableRunner(db, adminId) {
  await configRef(db).set({ updatedBy: adminId, updatedAt: FieldValue.serverTimestamp() });
  return { enabled: false, maxCost: null };
}

async function requireRunnerKey(db, key, tx) {
  if (!/^mk8_[A-Za-z0-9_-]{43}$/.test(key || '')) fail('runner_unauthorized', 401);
  const ref = configRef(db);
  const data = (await (tx ? tx.get(ref) : ref.get())).data();
  if (!/^[a-f0-9]{64}$/.test(data?.keyHash || '') || !timingSafeEqual(Buffer.from(data.keyHash, 'hex'), Buffer.from(sha256(key), 'hex'))) {
    fail('runner_unauthorized', 401);
  }
  return data;
}

function supplierPackage(remaining) {
  if (!Number.isSafeInteger(remaining) || remaining <= 0) return null;
  if (remaining <= 190) return { label: 'Rương SS', tickets: 190 };
  if (remaining <= 340) return { label: 'Full 3 Rương', tickets: 340 };
  if (remaining >= MIN_TICKETS && remaining <= MAX_TICKETS) return { label: 'Vé Nhảy', tickets: remaining, custom: true };
  return null;
}

function automationInProgress(order) {
  const attempt = order.modk8?.automation;
  return ['preparing', 'sending'].includes(attempt?.phase) && attempt.until > Date.now();
}

function eligible(order) {
  return order?.paymentStatus === 'paid' && Boolean(order.userId) && order.provider === 'modk8' && order.modk8;
}

async function claimModk8Order(db, key) {
  await requireRunnerKey(db, key);
  const queue = await db.collection('orders').where('status', '==', 'awaiting_provider')
    .orderBy('createdAt', 'asc').limit(40).get();
  for (const item of queue.docs) {
    if (automationInProgress(item.data())) continue;
    const claim = await db.runTransaction(async tx => {
      const [settings, snapshot] = await Promise.all([requireRunnerKey(db, key, tx), tx.get(item.ref)]);
      const order = snapshot.data();
      if (!eligible(order) || order.status !== 'awaiting_provider' || automationInProgress(order)) return null;

      const code = normalizeChungSucCode(order.chungSucCode);
      const offer = usesModk8Fallback(order) && supplierPackage(order.biTarget - order.biDone);
      const limit = Math.min(settings.maxCost, order.amount);
      if (!code || !offer || !Number.isSafeInteger(limit) || limit <= 0) {
        const reason = !code || !offer ? 'unsupported_quantity' : 'invalid_amount';
        tx.update(item.ref, { status: 'provider_processing', 'modk8.automation': { phase: 'review', reason } });
        return null;
      }

      const attemptId = randomUUID();
      tx.update(item.ref, { 'modk8.automation': { attemptId, phase: 'preparing', until: Date.now() + PREPARE_WINDOW_MS } });
      return { id: item.id, attemptId, code, offer, limit };
    });
    if (claim) return claim;
  }
  return null;
}

async function authorizeModk8Purchase(db, key, id, { attemptId, cost } = {}) {
  if (!Number.isSafeInteger(cost) || cost <= 0) fail('price_limit', 409);
  const ref = db.collection('orders').doc(id);
  return db.runTransaction(async tx => {
    const [settings, snapshot] = await Promise.all([requireRunnerKey(db, key, tx), tx.get(ref)]);
    const order = snapshot.data();
    const attempt = order?.modk8?.automation;
    if (!eligible(order) || order.status !== 'awaiting_provider' || attempt?.phase !== 'preparing'
      || attempt.attemptId !== attemptId || attempt.until <= Date.now()) fail('stale_attempt', 409);
    if (cost > Math.min(settings.maxCost, order.amount)) fail('price_limit', 409);

    // Once authorized, treat any unknown outcome as a possible purchase.
    const code = normalizeChungSucCode(order.chungSucCode);
    if (!code) fail('stale_attempt', 409);
    const dispatch = db.collection('modk8_dispatches').doc(sha256(code));
    if ((await tx.get(dispatch)).exists) fail('existing_code', 409);
    const until = Date.now() + SUBMIT_WINDOW_MS;
    tx.create(dispatch, { orderId: id, attemptId, createdAt: FieldValue.serverTimestamp() });
    tx.update(ref, {
      status: 'provider_processing',
      'modk8.automation': { ...attempt, phase: 'sending', cost, until, startedAt: FieldValue.serverTimestamp() },
    });
    return { submitWindowMs: SUBMIT_WINDOW_MS };
  });
}

async function reportModk8Purchase(db, key, id, { attemptId, result, reason } = {}) {
  if (result !== 'sent' && (result !== 'review' || !reasons.has(reason))) fail('invalid_outcome', 400);
  const ref = db.collection('orders').doc(id);
  return db.runTransaction(async tx => {
    const [, snapshot] = await Promise.all([requireRunnerKey(db, key, tx), tx.get(ref)]);
    const order = snapshot.data();
    const attempt = order?.modk8?.automation;
    if (!eligible(order) || !attempt || typeof attemptId !== 'string' || attempt.attemptId !== attemptId) fail('stale_attempt', 409);
    if (attempt.phase === result) return { phase: result };
    const finishing = ['provider_processing', 'provider_stopping'].includes(order.status) && attempt.phase === 'sending';
    const rejecting = result === 'review' && order.status === 'awaiting_provider' && attempt.phase === 'preparing';
    if (!finishing && !rejecting) fail('stale_attempt', 409);

    tx.update(ref, {
      status: rejecting ? 'provider_processing' : order.status,
      'modk8.automation': { ...attempt, phase: result, ...(result === 'review' && { reason }), finishedAt: FieldValue.serverTimestamp() },
    });
    return { phase: result };
  });
}

module.exports = { readRunnerSettings, pairRunner, disableRunner, claimModk8Order, authorizeModk8Purchase, reportModk8Purchase, automationInProgress };
