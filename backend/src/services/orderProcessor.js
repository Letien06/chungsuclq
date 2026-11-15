const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { randomUUID } = require('node:crypto');
const qvtool = require('./qvtool');
const accountPool = require('./accountPool');
const config = require('../config');
const { usesModk8Fallback } = require('./packageCatalog');
const { handOffToModk8 } = require('./modk8Handoff');
const { normalizeChungSucCode } = require('./chungSucCode');
const { stoppedOrderFields } = require('./orderStop');
const { QVTOOL } = require('./eventMode');

const LOCAL_BATCH_SIZE = 20;
const asNumber = (value, fallback = 0) => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : fallback; };
const LEASE_MS = Math.max(0, asNumber(config.qvtool.resultTimeout, 540000)) + 120000;
const isDeadReason = (reason) => /dead|invalid|banned|disabled|exhaust|h(?:ế|e)t\s*l(?:ư|u)ợt/i.test(String(reason || ''));
const isTemporaryReason = (reason) => /transport|timeout|network|server[_ -]?rejected|credit|rate|busy|temporar|unavailable|429|5\d\d/i.test(String(reason || ''));

async function settleAccounts(accounts, result) {
  const rowsByUsername = new Map(result.success.concat(result.failed).map((row) => [row.username, row]));
  for (const account of accounts) {
    const row = rowsByUsername.get(account.username);
    if (!row) await accountPool.releaseAccounts([account.id]);
    else if (result.success.includes(row)) await accountPool.markUsedSuccess(account.id, row.biEarned || 0);
    else if (isDeadReason(row.reason)) await accountPool.markDead(account.id, row.reason);
    else if (isTemporaryReason(row.reason)) await accountPool.releaseAccounts([account.id]);
    else await accountPool.markUsedSuccess(account.id, 0);
  }
}

async function writeBatchLogs(db, orderId, batchNumber, phase, result) {
  const batch = db.batch();
  const common = { orderId, batchId: result.batchId, batchNumber, phase, provider: 'qvtool', createdAt: FieldValue.serverTimestamp() };
  for (const row of result.success) batch.set(db.collection('order_logs').doc(), { ...common, username: row.username, result: 'success', biEarned: row.biEarned, raw: row.raw });
  for (const row of result.failed) batch.set(db.collection('order_logs').doc(), { ...common, username: row.username, result: 'failed', biEarned: 0, reason: row.reason, raw: row.raw });
  batch.set(db.collection('order_logs').doc(), { ...common, event: 'batch_completed', result: result.status, totalBi: result.totalBi, successCount: result.success.length, failedCount: result.failed.length, charged: result.charged });
  await batch.commit();
}

async function claimOrder(db, orderRef, leaseId) {
  return db.runTransaction(async tx => {
    const data = (await tx.get(orderRef)).data();
    if (!data || data.processingLeaseUntil > Date.now()) return null;
    if (data.paymentMethod && data.paymentStatus !== 'paid') return null;
    const resumable = ['partial', 'awaiting_stock'].includes(data.status) && asNumber(data.biDone) < asNumber(data.biTarget);
    const pendingBatch = ['processing', 'stopping'].includes(data.status) && data.qvtoolBatchPending === true && data.qvtoolBatchId;
    if (data.status === 'stopping' && !pendingBatch) {
      tx.update(orderRef, {
        ...stoppedOrderFields(), qvtoolBatchStarting: false, qvtoolBatchPending: false,
        ...(data.qvtoolBatchStarting || data.qvtoolBatchPending ? { stopUnconfirmed: true } : {}),
      });
      return null;
    }
    if (data.status !== 'queued' && !resumable && !pendingBatch) return null;
    const status = data.status === 'stopping' ? 'stopping' : 'processing';
    tx.update(orderRef, {
      status, processingLeaseId: leaseId, processingLeaseUntil: Date.now() + LEASE_MS,
      ...(status === 'processing' && { processingStartedAt: FieldValue.serverTimestamp() }),
    });
    return { ...data, status };
  });
}

async function saveProgress(db, orderRef, leaseId, patch, { reserveBatch = false, uncertainSubmission = false } = {}) {
  return db.runTransaction(async tx => {
    const order = (await tx.get(orderRef)).data();
    if (order?.processingLeaseId !== leaseId || !['processing', 'stopping'].includes(order.status)) return null;
    if (reserveBatch && (order.status !== 'processing' || order.qvtoolBatchStarting || order.qvtoolBatchPending)) return null;

    if (order.status === 'stopping') {
      const pending = patch.qvtoolBatchPending ?? order.qvtoolBatchPending;
      const starting = patch.qvtoolBatchStarting ?? order.qvtoolBatchStarting;
      if (!pending && !starting) {
        tx.update(orderRef, { ...patch, ...stoppedOrderFields(), ...(uncertainSubmission && { stopUnconfirmed: true }) });
        return 'stopped';
      }
    }
    const status = order.status === 'stopping' ? 'stopping' : patch.status ?? order.status;
    tx.update(orderRef, { ...patch, status, processingLeaseUntil: Date.now() + LEASE_MS });
    return status;
  });
}

/** Process initial accounts, then measured top-up batches until target or pool exhaustion. */
async function processOrder(orderId) {
  const db = getFirestore();
  const orderRef = db.collection('orders').doc(orderId);
  const leaseId = randomUUID();
  const order = await claimOrder(db, orderRef, leaseId);
  if (!order) return { success: false, message: 'Order is not ready to process' };
  try {
    return await processClaimedOrder(db, orderRef, order, leaseId);
  } finally {
    await db.runTransaction(async tx => {
      const current = (await tx.get(orderRef)).data();
      if (current?.processingLeaseId === leaseId) {
        tx.update(orderRef, { processingLeaseId: FieldValue.delete(), processingLeaseUntil: FieldValue.delete() });
      }
    }).catch(error => console.warn('[Orders] Unable to release order lease:', error.code || 'internal'));
  }
}

async function processClaimedOrder(db, orderRef, order, leaseId) {
  const orderId = orderRef.id;
  const save = (patch, options) => saveProgress(db, orderRef, leaseId, patch, options);
  const localOnly = order.fulfillmentMode === QVTOOL;
  const useModk8 = !localOnly && usesModk8Fallback(order) && order.paymentStatus === 'paid' && Boolean(order.userId);
  const useLocalAccounts = localOnly || useModk8;
  const inviteCode = normalizeChungSucCode(order.chungSucCode);

  // New orders have a snapshot even if their package was removed after checkout.
  let pkg = { totalBi: order.biTarget, accRequired: order.accRequired, biPerAcc: order.biPerAcc };
  if (!(order.biTarget > 0 && order.accRequired > 0)) {
    const settings = await db.collection('settings').doc('packages').get();
    const packages = settings.exists ? settings.data() : config.defaultPackages;
    pkg = packages[order.packageId] || config.defaultPackages[order.packageId];
  }
  if (!pkg && !order.qvtoolBatchPending) {
    await save({ status: 'failed', error: `Unknown package: ${order.packageId}`, completedAt: FieldValue.serverTimestamp() });
    return { success: false, message: 'Unknown package' };
  }
  pkg ??= {};

  // Prefer the immutable values captured when the order was paid. This keeps
  // an admin price/package edit from changing an already-created order.
  const target = Math.max(0, asNumber(order.biTarget, asNumber(pkg.totalBi)));
  const initialCount = Math.max(1, asNumber(order.accRequired, asNumber(pkg.accRequired, 1)));
  const perAccountBi = Math.max(1, asNumber(order.biPerAcc, asNumber(pkg.biPerAcc, target / initialCount || 38)));
  let biDone = Math.max(0, asNumber(order.biDone));
  let successCount = Math.max(0, asNumber(order.successCount));
  let failedCount = Math.max(0, asNumber(order.failedCount));
  let charged = Math.max(0, asNumber(order.charged));
  let batchIds = Array.isArray(order.qvtoolBatchIds) ? [...order.qvtoolBatchIds] : (order.qvtoolBatchId ? [order.qvtoolBatchId] : []);
  let batchNumber = batchIds.length;
  // A partial order already has batches recorded; resume with only the
  // number of accounts needed for its remaining ticket target.
  let firstBatch = batchIds.length === 0 && biDone === 0;
  const maxBatches = Math.max(1, asNumber(config.maxOrderBatches, 20));
  const maxAccounts = Math.max(initialCount, asNumber(config.maxOrderAccounts, 100));
  let claimedOwnAccounts = 0;
  let activeAccounts = [];
  let batchStarting = false;
  let pendingBatchState = null;
  let lastSource = order.qvtoolSource || null;

  try {
    // A timed-out provider request may still be running. Poll that same batch
    // before creating anything new, preventing duplicate assistance.
    if (order.qvtoolBatchPending && order.qvtoolBatchId) {
      pendingBatchState = { id: order.qvtoolBatchId, accountIds: order.qvtoolBatchAccountIds || [], source: lastSource };
      const batch = order.status === 'stopping'
        ? await qvtool.getBatch(order.qvtoolBatchId)
        : await qvtool.waitForBatch(order.qvtoolBatchId);
      const pending = qvtool.normalizeResults(batch);
      if (pending.timedOut || !qvtool.isTerminal(pending.status)) {
        return { success: false, message: 'QVTool batch vẫn đang xử lý, chưa tạo batch mới.' };
      }
      const pendingAccounts = await accountPool.getAccountsByIds(pendingBatchState.accountIds);
      await settleAccounts(pendingAccounts, pending);
      if (pending.batchId && !batchIds.includes(pending.batchId)) batchIds.push(pending.batchId);
      batchNumber = batchIds.length;
      biDone += pending.totalBi;
      successCount += pending.success.length;
      failedCount += pending.failed.length;
      charged += pending.charged;
      await writeBatchLogs(db, orderId, batchNumber || 1, 'resume', pending);
      const status = await save({ qvtoolBatchStarting: false, qvtoolBatchPending: false, qvtoolBatchAccountIds: [], qvtoolBatchIds: batchIds, biDone, successCount, failedCount, charged });
      pendingBatchState = null;
      if (status !== 'processing') return { success: false, message: 'Đơn đã ngừng tạo lượt mới.' };
      firstBatch = false;
    }
    if (!inviteCode && biDone < target) {
      const error = 'Mã mời lưu trên đơn không hợp lệ.';
      await save({ status: 'failed', error, completedAt: FieldValue.serverTimestamp() });
      return { success: false, message: error };
    }
    let batchesProcessed = 0;
    while (biDone < target && batchesProcessed < maxBatches) {
      const neededBi = Math.max(0, target - biDone);
      const calculated = firstBatch ? initialCount : Math.max(1, Math.ceil(neededBi / perAccountBi));
      const requested = Math.min(calculated, maxAccounts - claimedOwnAccounts, useLocalAccounts ? LOCAL_BATCH_SIZE : calculated);
      if (!requested) break;
      let accounts = await accountPool.claimAvailableAccounts(requested);
      let source = 'own';
      if (localOnly && accounts.length === 0) {
        const status = await save({ status: 'awaiting_stock', completedAt: null });
        return { success: false, message: status === 'awaiting_stock' ? 'Đang chờ bổ sung acc trong kho.' : 'Đơn đã thay đổi trạng thái.' };
      }
      if (useModk8 && accounts.length === 0) {
        const handedOff = await handOffToModk8(db, orderRef, {
          biDone, biTarget: target, successCount, failedCount, charged,
          qvtoolSource: lastSource, qvtoolBatchIds: batchIds, qvtoolBatchId: batchIds.at(-1) || null,
        }, leaseId);
        return { success: handedOff, message: handedOff ? 'Đã chuyển đơn vào hàng chờ MODK8.' : 'Đơn đã thay đổi trạng thái.' };
      }
      if (!useLocalAccounts && accounts.length < requested) {
        if (accounts.length) await accountPool.releaseAccounts(accounts.map((account) => account.id));
        accounts = [];
        source = 'stock';
      }
      activeAccounts = accounts;
      claimedOwnAccounts += accounts.length;
      const perCode = source === 'own' ? accounts.length : requested;
      // The reservation and the admin stop request use the same order document.
      if (!await save({ qvtoolBatchStarting: true }, { reserveBatch: true })) {
        if (accounts.length) await accountPool.releaseAccounts(accounts.map(account => account.id));
        return { success: false, message: 'Đơn đã ngừng tạo lượt mới.' };
      }
      batchStarting = true;
      const batch = await qvtool.createBatch({ code: inviteCode, accounts, perCode, source });
      if (!batch?.id) throw new Error('QVTool không trả về mã lượt đã gửi.');
      pendingBatchState = { id: batch.id, accountIds: accounts.map((account) => account.id), source };
      const pendingStatus = await save({ qvtoolBatchStarting: false, qvtoolBatchPending: true, qvtoolBatchId: batch.id, qvtoolBatchAccountIds: pendingBatchState.accountIds, qvtoolSource: source });
      if (!pendingStatus) return { success: false, message: 'Đơn đã đổi phiên xử lý.' };
      batchStarting = false;
      const result = qvtool.normalizeResults(await qvtool.waitForBatch(batch.id));
      if (result.timedOut || !qvtool.isTerminal(result.status)) {
        return { success: false, message: 'QVTool batch vẫn đang xử lý.' };
      }
      await settleAccounts(accounts, result);
      batchesProcessed += 1;
      batchNumber += 1;
      batchIds.push(result.batchId);
      biDone += result.totalBi;
      successCount += result.success.length;
      failedCount += result.failed.length;
      charged += result.charged;
      lastSource = source;
      await writeBatchLogs(db, orderId, batchNumber, firstBatch ? 'initial' : 'topup', result);
      const status = await save({ provider: 'qvtool', qvtoolBatchPending: false, qvtoolBatchAccountIds: [], qvtoolBatchId: result.batchId, qvtoolBatchIds: batchIds, qvtoolSource: source, biDone, biTarget: target, successCount, failedCount, charged });
      pendingBatchState = null;
      activeAccounts = [];
      if (status !== 'processing') return { success: false, message: 'Đơn đã ngừng tạo lượt mới.' };
      firstBatch = false;
      if (result.status !== 'completed' || result.totalBi <= 0 || result.success.length === 0) break;
    }

    const reachedTarget = biDone >= target;
    const status = reachedTarget ? 'completed' : 'partial';
    const saved = await save({ status, provider: 'qvtool', qvtoolBatchIds: batchIds, qvtoolBatchId: batchIds[batchIds.length - 1] || null, qvtoolSource: lastSource, biDone, biTarget: target, successCount, failedCount, charged, completedAt: FieldValue.serverTimestamp(), ...(reachedTarget ? {} : { partialReason: 'target_not_reached_or_account_pool_exhausted' }) });
    return { success: saved === 'completed', message: `${saved || 'Đơn đã đổi trạng thái'}: ${biDone}/${target} Vé nhảy` };
  } catch (error) {
    if (pendingBatchState) {
      await save({ qvtoolBatchStarting: false, qvtoolBatchPending: true, qvtoolBatchId: pendingBatchState.id, qvtoolBatchAccountIds: pendingBatchState.accountIds, qvtoolSource: pendingBatchState.source, lastError: error.message });
      return { success: false, message: 'QVTool batch đang xử lý, sẽ được kiểm tra lại.' };
    }
    const retryCount = (order.retryCount || 0) + 1;
    const uncertainSubmission = batchStarting && (!error.status || error.status === 408 || error.status >= 500);
    const retry = retryCount < config.maxRetries
      ? { status: 'queued', lastError: error.message }
      : { status: biDone > 0 ? 'partial' : 'failed', error: error.message, completedAt: FieldValue.serverTimestamp() };
    const saved = await save({ ...retry, qvtoolBatchStarting: false, retryCount, biDone, biTarget: target }, { uncertainSubmission });
    if (activeAccounts.length && !(uncertainSubmission && saved === 'stopped')) {
      await accountPool.releaseAccounts(activeAccounts.map(account => account.id));
    }
    return { success: false, message: error.message };
  }
}

module.exports = { processOrder };
