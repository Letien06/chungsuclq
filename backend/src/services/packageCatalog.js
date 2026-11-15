const RETIRED_PACKAGE_ID = '25_bi_le';
const TICKET_PACKAGE_ID = 've_nhay';
const MIN_TICKETS = 1000;
const MAX_TICKETS = 38000;
const MODK8_FIXED_PACKAGES = new Map([
  ['ruong_skin_ss', { name: 'RƯƠNG SS', tickets: 190 }],
  ['ruong_ss', { name: 'RƯƠNG SS', tickets: 190 }],
  ['full_3_ruong', { name: 'FULL 3 RƯƠNG', tickets: 340 }],
  ['full_ruong', { name: 'FULL 3 RƯƠNG', tickets: 340 }],
]);

function alignPackage(id, pkg) {
  if (id === RETIRED_PACKAGE_ID) return { ...pkg, enabled: false };
  const fixed = MODK8_FIXED_PACKAGES.get(id);
  if (!fixed) return pkg;
  return { ...pkg, name: fixed.name, totalBi: fixed.tickets, bi: fixed.tickets };
}

function usesModk8Fallback(order) {
  return order.packageId === TICKET_PACKAGE_ID || MODK8_FIXED_PACKAGES.has(order.packageId);
}

function isPackageForSale(id, pkg) {
  if (!pkg || id === RETIRED_PACKAGE_ID || pkg.enabled === false) return false;
  return id !== TICKET_PACKAGE_ID || (pkg.enabled === true && Number.isSafeInteger(pkg.price) && pkg.price > 0);
}

function publicPackages(catalogue) {
  return Object.fromEntries(Object.entries(catalogue)
    .filter(([id, pkg]) => isPackageForSale(id, pkg))
    .map(([id, pkg]) => [id, alignPackage(id, pkg)]));
}

async function initializeModk8Catalogue(db, defaults) {
  const settings = db.collection('settings');
  const packagesRef = settings.doc('packages');
  const rolloutRef = settings.doc('modk8_catalogue_rollout');
  await db.runTransaction(async (tx) => {
    if ((await tx.get(rolloutRef)).exists) return;
    const current = await tx.get(packagesRef);
    const source = current.exists ? current.data() : defaults;
    const packages = Object.fromEntries(Object.entries(source).map(([id, pkg]) => [id, alignPackage(id, pkg)]));
    packages[TICKET_PACKAGE_ID] ??= defaults[TICKET_PACKAGE_ID];
    tx.set(packagesRef, packages);
    tx.create(rolloutRef, { version: 1 });
  });
}

module.exports = {
  TICKET_PACKAGE_ID, MIN_TICKETS, MAX_TICKETS, alignPackage, usesModk8Fallback,
  isPackageForSale, publicPackages, initializeModk8Catalogue,
};
