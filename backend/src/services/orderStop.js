const { FieldValue } = require('firebase-admin/firestore');

const STOPPABLE = new Set(['queued', 'processing', 'partial', 'awaiting_stock', 'awaiting_provider', 'provider_processing']);
const STOP_REQUESTED = new Set(['stopping', 'provider_stopping', 'stopped']);

function stoppedOrderFields() {
  return {
    status: 'stopped',
    stoppedAt: FieldValue.serverTimestamp(),
    completedAt: FieldValue.serverTimestamp(),
    processingLeaseId: FieldValue.delete(),
    processingLeaseUntil: FieldValue.delete(),
  };
}

async function requestOrderStop(db, id, adminId) {
  const orderRef = db.collection('orders').doc(id);
  return db.runTransaction(async tx => {
    const order = (await tx.get(orderRef)).data();
    if (!order) return null;
    if (STOP_REQUESTED.has(order.status)) return { id, status: order.status, stopUnconfirmed: order.stopUnconfirmed === true };
    if (!STOPPABLE.has(order.status)) return { id, conflict: true };

    let status = 'stopped';
    if (order.status === 'provider_processing') status = 'provider_stopping';
    else if (order.qvtoolBatchStarting || order.qvtoolBatchPending) status = 'stopping';

    tx.update(orderRef, {
      ...(status === 'stopped' ? stoppedOrderFields() : { status, completedAt: null }),
      stopRequestedBy: adminId,
      stopRequestedAt: FieldValue.serverTimestamp(),
    });
    return { id, status };
  });
}

module.exports = { stoppedOrderFields, requestOrderStop };
