const { FieldValue } = require('firebase-admin/firestore');
const { normalizeChungSucCode } = require('./chungSucCode');
const { MIN_TICKETS, MAX_TICKETS, usesModk8Fallback } = require('./packageCatalog');
const { stoppedOrderFields } = require('./orderStop');
const { automationInProgress } = require('./modk8Automation');

const ACTIVE_STATUSES = ['awaiting_provider', 'provider_processing', 'provider_stopping'];

function suggestedPackage(remaining) {
  if (remaining <= 190) return 'Rương SS (190 vé)';
  if (remaining <= 340) return 'Full 3 Rương (340 vé)';
  if (remaining < MIN_TICKETS) return 'Kiểm tra các lượt Rương SS / Full 3 Rương cho phần còn thiếu';
  return `Vé Nhảy (${Math.min(remaining, MAX_TICKETS).toLocaleString('vi-VN')} vé)`;
}

async function handOffToModk8(db, orderRef, progress, leaseId) {
  return db.runTransaction(async tx => {
    const order = (await tx.get(orderRef)).data();
    if (!order?.userId || order.paymentStatus !== 'paid' || order.status !== 'processing' || order.processingLeaseId !== leaseId || order.qvtoolBatchPending
      || !usesModk8Fallback(order) || !normalizeChungSucCode(order.chungSucCode)
      || progress.biDone >= progress.biTarget) return false;
    tx.update(orderRef, {
      ...progress,
      status: 'awaiting_provider',
      provider: 'modk8',
      qvtoolBatchPending: false,
      qvtoolBatchAccountIds: [],
      completedAt: null,
      partialReason: FieldValue.delete(),
      modk8: { localTickets: progress.biDone, deliveredTickets: 0, queuedAt: FieldValue.serverTimestamp() },
    });
    return true;
  });
}

function summarize(id, data) {
  const remaining = Math.max(0, data.biTarget - data.biDone);
  const automation = data.modk8.automation;
  const inProgress = automationInProgress(data);
  const phase = automation?.phase === 'sending' && !inProgress ? 'review' : automation?.phase;
  return {
    id,
    status: data.status,
    packageName: data.packageName,
    code: normalizeChungSucCode(data.chungSucCode),
    target: data.biTarget,
    done: data.biDone,
    remaining,
    deliveredTickets: data.modk8.deliveredTickets,
    ...(phase && (phase !== 'preparing' || inProgress) && { automation: {
      phase, cost: automation.cost ?? null,
      reason: phase === 'review' ? automation.reason || 'unverified_submission' : null,
    } }),
    suggestion: remaining > 0 ? suggestedPackage(remaining) : '',
  };
}

async function listModk8Orders(db) {
  const snapshot = await db.collection('orders').where('status', 'in', ACTIVE_STATUSES)
    .orderBy('createdAt', 'asc').limit(100).get();
  return snapshot.docs.map(doc => summarize(doc.id, doc.data()));
}

function fail(message, status) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

async function updateModk8Order(db, id, input, actor) {
  const { action, tickets } = input || {};
  if (!['start', 'progress', 'finish_stop'].includes(action)) fail('Thao tác không hợp lệ.', 400);
  if (action !== 'start' && (!Number.isSafeInteger(tickets) || tickets < 0)) {
    fail('Nhập tổng số vé thực nhận từ MODK8.', 400);
  }
  const orderRef = db.collection('orders').doc(id);
  return db.runTransaction(async tx => {
    const order = (await tx.get(orderRef)).data();
    if (order?.provider !== 'modk8' || !order.modk8 || !order.userId || order.paymentStatus !== 'paid') {
      fail('Không tìm thấy đơn đang chuyển qua MODK8.', 404);
    }
    if (automationInProgress(order)) fail('Trình chạy đang gửi đơn. Hãy đợi kết quả trước khi xử lý thủ công.', 409);
    if (action === 'start') {
      if (order.status === 'provider_processing') return summarize(id, order);
      if (order.status !== 'awaiting_provider') fail('Đơn này không còn chờ xử lý.', 409);
      const { automation: _expiredAttempt, ...modk8 } = order.modk8;
      const next = {
        status: 'provider_processing',
        modk8: { ...modk8, startedAt: FieldValue.serverTimestamp(), startedBy: actor.uid },
      };
      tx.update(orderRef, next);
      return summarize(id, { ...order, ...next });
    }
    const finishingStop = action === 'finish_stop';
    const terminalStatus = finishingStop ? 'stopped' : 'completed';
    if (order.status === terminalStatus && tickets === order.modk8.deliveredTickets) return summarize(id, order);
    if (order.status !== (finishingStop ? 'provider_stopping' : 'provider_processing')) {
      fail('Thao tác không khớp trạng thái đơn. Hãy tải lại hàng chờ.', 409);
    }
    if (tickets < order.modk8.deliveredTickets) fail('Tổng vé không thể thấp hơn số đã ghi nhận.', 409);
    const biDone = order.modk8.localTickets + tickets;
    if (!Number.isSafeInteger(biDone) || tickets > order.biTarget + MAX_TICKETS) fail('Số vé ghi nhận vượt giới hạn.', 400);
    const completed = biDone >= order.biTarget;
    const next = {
      biDone,
      ...(finishingStop ? stoppedOrderFields() : {
        status: completed ? 'completed' : 'provider_processing',
        completedAt: completed ? FieldValue.serverTimestamp() : null,
      }),
      modk8: { ...order.modk8, deliveredTickets: tickets, updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.uid },
    };
    tx.update(orderRef, next);
    return summarize(id, { ...order, ...next });
  });
}

module.exports = { handOffToModk8, listModk8Orders, updateModk8Order };
