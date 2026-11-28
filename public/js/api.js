/**
 * Restaurant OS — Zero-Key Frontend API Client
 * All database credentials live strictly on the Vercel backend (/api/*).
 */
window.API = (function() {
  async function req(url, opts = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  return {
    getSession: () => req('/api/auth'),
    login: (pin) => req('/api/auth', { method: 'POST', body: JSON.stringify({ pin }) }),
    logout: () => req('/api/auth', { method: 'DELETE' }),
    getConsole: (shopId) => req(`/api/console${shopId ? '?shop_id=' + encodeURIComponent(shopId) : ''}`),
    consoleAction: (action, payload) => req('/api/console', { method: 'POST', body: JSON.stringify({ action, payload }) }),
    getPublicMenu: (shop, table) => req(`/api/public-menu?shop=${encodeURIComponent(shop || '')}&table=${encodeURIComponent(table || '')}`),
    placeCustomerOrder: (body) => req('/api/customer-order', { method: 'POST', body: JSON.stringify(body) }),
    sendCustomerPing: (body) => req('/api/customer-ping', { method: 'POST', body: JSON.stringify(body) }),
    exportDBUrl: () => '/api/export-db'
  };
})();
