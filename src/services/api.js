/**
 * API Helper - Centralized API calls to backend
 */

import { getCurrentUserIdToken } from './firebaseAuth';

// Backend URL. Vercel does not always have VITE_API_URL configured, so keep a
// production fallback instead of accidentally sending API calls to the SPA
// rewrite and silently falling back to bundled demo settings.
const API_BASE = import.meta.env.VITE_API_URL || (
  import.meta.env.DEV ? 'http://localhost:10000/api' : 'https://chungsuclq-backend.onrender.com/api'
);

/**
 * Helper to make API requests
 */
async function apiRequest(path, { authenticated = true, headers: requestHeaders, responseType = 'json', ...options } = {}) {
  const url = `${API_BASE}${path}`;
  const headers = new Headers(requestHeaders);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (authenticated && !headers.has('Authorization')) {
    try {
      const idToken = await getCurrentUserIdToken();
      if (idToken) headers.set('Authorization', `Bearer ${idToken}`);
    } catch (error) {
      console.warn('[API] Could not load Firebase ID token:', error);
    }
  }

  const response = await fetch(url, {
    ...options,
    headers,
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: response.statusText }));
    const error = new Error(body?.error || `API Error: ${response.status}`);
    error.status = response.status;
    error.code = body?.code;
    throw error;
  }

  return responseType === 'blob' ? response.blob() : response.json();
}

// ==========================================
// Orders API
// ==========================================

export async function createOrder({ chungSucCode, packageId, quantity = 1, ticketsPerCode, clientRequestId = '' }) {
  const idToken = await getCurrentUserIdToken();
  if (!idToken) {
    throw new Error('Vui lòng đăng nhập Google trước khi đặt đơn.');
  }
  return apiRequest('/orders', {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ chungSucCode, packageId, quantity, ticketsPerCode, clientRequestId }),
  });
}

export function getOrderStatus(orderId, signal) {
  return apiRequest(`/orders/${encodeURIComponent(orderId)}`, { signal });
}

export const getTopUpConfig = (signal) => apiRequest('/payments/config', { signal });
export const listTopUps = (signal) => apiRequest('/payments/topups', { signal });
export const getTopUp = (id, signal) => apiRequest(`/payments/topups/${encodeURIComponent(id)}`, { signal });

export function createTopUp(amount, clientRequestId) {
  return apiRequest('/payments/topups', {
    method: 'POST',
    body: JSON.stringify({ amount, clientRequestId }),
  });
}

export function listPaymentTransactions(cursor) {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return apiRequest(`/payments/transactions${query}`);
}

export async function listOrders(params = {}, signal) {
  const query = new URLSearchParams(params).toString();
  return apiRequest(`/orders${query ? `?${query}` : ''}`, { signal });
}

export async function getOrderLogs(orderId) {
  return apiRequest(`/orders/${orderId}/logs`);
}

// ==========================================
// Accounts API (Admin)
// ==========================================

export async function getAccountStats() {
  return apiRequest('/accounts/stats');
}

export function listAccountInventory(cursor, signal) {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return apiRequest(`/accounts/inventory${query}`, { signal });
}

export function exportAccountInventory(signal) {
  return apiRequest('/accounts/export', { responseType: 'blob', signal });
}

export async function importAccounts(text) {
  return apiRequest('/accounts/import', {
    method: 'POST',
    body: JSON.stringify({ text }),
  });
}

export async function deleteAccount(accountId) {
  return apiRequest(`/accounts/${accountId}`, {
    method: 'DELETE',
  });
}

export async function purgeDeadAccounts() {
  return apiRequest('/accounts/dead/purge', {
    method: 'DELETE',
  });
}

// ==========================================
// Settings API (Admin)
// ==========================================

export async function getSettings() {
  return apiRequest('/settings');
}

// Public storefront endpoint. Unlike getSettings(), this response contains
// only package definitions and never exposes admin payment configuration.
export function getPublicPackages(signal) {
  return apiRequest('/packages', { authenticated: false, signal });
}

// Public storefront branding/support settings. Payment details are never
// requested by this endpoint.
export function getPublicSiteInfo(signal) {
  return apiRequest('/site-info', { authenticated: false, signal });
}

export async function updateSettings(packages) {
  return apiRequest('/settings', {
    method: 'PUT',
    body: JSON.stringify(packages),
  });
}

export async function updateSiteInfo(siteInfo) {
  return apiRequest('/settings/site-info', {
    method: 'PUT',
    body: JSON.stringify(siteInfo),
  });
}

export async function updatePaymentInfo(paymentInfo) {
  return apiRequest('/settings/payment-info', {
    method: 'PUT',
    body: JSON.stringify(paymentInfo),
  });
}

export async function resetSettings() {
  return apiRequest('/settings/reset', {
    method: 'POST',
  });
}

export async function testToolLive(code) {
  return apiRequest('/settings/test-tool', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
}

// ==========================================
// Admin API
// ==========================================

export async function getAdminStats() {
  return apiRequest('/admin/stats');
}

export const getEventMode = signal => apiRequest('/admin/event-mode', { signal });

export function updateEventMode(mode) {
  return apiRequest('/admin/event-mode', { method: 'PUT', body: JSON.stringify({ mode }) });
}

export function stopAdminOrder(id) {
  return apiRequest(`/admin/orders/${encodeURIComponent(id)}/stop`, { method: 'POST' });
}

export const listModk8Orders = (signal) => apiRequest('/admin/modk8/orders', { signal });

export const getModk8Runner = signal => apiRequest('/admin/modk8/runner', { signal });

export const pairModk8Runner = maxCost => apiRequest('/admin/modk8/runner', {
  method: 'PUT', body: JSON.stringify({ maxCost }),
});

export const disableModk8Runner = () => apiRequest('/admin/modk8/runner', { method: 'DELETE' });

export function updateModk8Order(id, changes) {
  return apiRequest(`/admin/modk8/orders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(changes),
  });
}

export async function listAdminUsers(params = {}) {
  const query = new URLSearchParams(params).toString();
  try {
    return await apiRequest(`/admin/users${query ? `?${query}` : ''}`);
  } catch (error) {
    // Older Render instances exposed the compatibility path while rolling
    // out the admin route. Retry there so the panel recovers during deploy.
    if (String(error.message).includes('404') || String(error.message).toLowerCase().includes('not found')) {
      return apiRequest(`/users${query ? `?${query}` : ''}`);
    }
    throw error;
  }
}

export async function updateAdminUser(uid, changes) {
  return apiRequest(`/admin/users/${encodeURIComponent(uid)}`, {
    method: 'PATCH',
    body: JSON.stringify(changes),
  });
}

export async function getMyBalance() {
  return apiRequest('/account/balance');
}

export async function triggerProcessOrders() {
  return apiRequest('/admin/process', {
    method: 'POST',
  });
}

export async function healthCheck() {
  return apiRequest('/health');
}

