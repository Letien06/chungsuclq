const { FieldValue } = require('firebase-admin/firestore');
const { usesModk8Fallback } = require('./packageCatalog');

const PAUSED = 'paused';
const QVTOOL = 'qvtool';
const MODK8 = 'modk8';
const AUTO = 'auto';
const selectableModes = new Set([PAUSED, QVTOOL, MODK8]);
const orderPausedMessage = 'Sự kiện Chung Sức đang tạm dừng nhận đơn.';

const eventModeRef = db => db.collection('settings').doc('event_mode');

async function readEventMode(db, tx) {
  const ref = eventModeRef(db);
  const snapshot = await (tx ? tx.get(ref) : ref.get());
  if (!snapshot.exists) return AUTO;
  const mode = snapshot.data()?.mode;
  return selectableModes.has(mode) ? mode : PAUSED;
}

function setEventMode(db, mode, adminId) {
  return eventModeRef(db).set({ mode, updatedBy: adminId, updatedAt: FieldValue.serverTimestamp() });
}

function supportsPackage(mode, packageId) {
  return mode !== MODK8 || usesModk8Fallback({ packageId });
}

function paidOrderQueueFields(mode, timestamp) {
  if (mode !== MODK8) return { status: 'queued' };
  return {
    status: 'awaiting_provider',
    provider: MODK8,
    modk8: { localTickets: 0, deliveredTickets: 0, queuedAt: timestamp },
  };
}

module.exports = { PAUSED, QVTOOL, MODK8, selectableModes, orderPausedMessage, readEventMode, setEventMode, supportsPackage, paidOrderQueueFields };
