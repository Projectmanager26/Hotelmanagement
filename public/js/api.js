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
    updateCredentials: (old_password, new_login_id, new_password, confirm_password) => req('/api/auth', { method: 'PUT', body: JSON.stringify({ old_password, new_login_id, new_password, confirm_password }) }),
    getConsole: (scope = 'all') => req(`/api/console?scope=${encodeURIComponent(scope)}`),
    action: (action, payload) => req('/api/console', { method: 'POST', body: JSON.stringify({ action, payload }) }),
    sendReport: () => req('/api/send-report', { method: 'POST' }),
    uploadFile: async (file, folder = 'dishes') => {
      if (file.size > 4.1 * 1024 * 1024) throw new Error('File must be under 4 MB');
      const base64 = await fileToBase64(file);
      return req('/api/upload', { method: 'POST', body: JSON.stringify({ filename: file.name, contentType: file.type, base64, folder }) });
    },
    getPublicMenu: (table, phone = '') => {
      const q = new URLSearchParams();
      if (table) q.set('table', table);
      if (phone) q.set('phone', phone);
      return req(`/api/public-menu?${q.toString()}`);
    },
    placeOrder: (body) => req('/api/customer-order', { method: 'POST', body: JSON.stringify(body) }),
    sendPing: (body) => req('/api/customer-ping', { method: 'POST', body: JSON.stringify(body) }),
    sendFeedback: (body) => req('/api/customer-feedback', { method: 'POST', body: JSON.stringify(body) }),
    reserveTable: (body) => req('/api/customer-reserve', { method: 'POST', body: JSON.stringify(body) }),
    exportCsvUrl: (table) => `/api/export-csv?table=${encodeURIComponent(table)}`
  };
})();
