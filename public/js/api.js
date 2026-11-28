window.API = (function() {
  async function req(url, opts = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.payload = data;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  return {
    getSession: () => req('/api/auth'),
    login: (login_id, password) => req('/api/auth', { method: 'POST', body: JSON.stringify({ login_id, password }) }),
    logout: () => req('/api/auth', { method: 'DELETE' }),
    getConsole: () => req('/api/console'),
    action: (action, payload) => req('/api/console', { method: 'POST', body: JSON.stringify({ action, payload }) }),
    uploadFile: async (file, folder = 'dishes') => {
      if (file.size > 4.1 * 1024 * 1024) throw new Error('File must be under 4 MB');
      const base64 = await fileToBase64(file);
      return req('/api/upload', { method: 'POST', body: JSON.stringify({ filename: file.name, contentType: file.type, base64, folder }) });
    },
    getPublicMenu: (table) => req(`/api/public-menu${table ? '?table=' + encodeURIComponent(table) : ''}`),
    placeOrder: (body) => req('/api/customer-order', { method: 'POST', body: JSON.stringify(body) }),
    sendPing: (body) => req('/api/customer-ping', { method: 'POST', body: JSON.stringify(body) }),
    sendFeedback: (body) => req('/api/customer-feedback', { method: 'POST', body: JSON.stringify(body) }),
    exportCsvUrl: (table) => `/api/export-csv?table=${encodeURIComponent(table)}`
  };
})();
