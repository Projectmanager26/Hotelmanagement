const { getAdminDB, getClientIp, verifyAuth, logAudit } = require('./_lib/security');

function toCSV(rows) {
  if (!rows || !rows.length) return 'No data available\n';
  const headers = Object.keys(rows[0]);
  const escapeCell = (val) => {
    if (val === null || val === undefined) return '';
    const str = typeof val === 'object' ? JSON.stringify(val) : String(val);
    if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };
  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(headers.map(h => escapeCell(r[h])).join(','));
  }
  return '\uFEFF' + lines.join('\r\n'); // UTF-8 BOM for clean Excel opening
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const user = verifyAuth(req);
    if (!user || !['superadmin', 'admin'].includes(user.role)) {
      return res.status(403).json({ error: 'Admin or Super Admin access required.' });
    }

    const db = getAdminDB();
    const isSuper = user.role === 'superadmin';
    const table = String(req.query.table || 'orders').toLowerCase();
    const shopFilter = isSuper ? (req.query.shop_id || null) : user.shop_id;

    const allowedTables = isSuper
      ? ['shops', 'staff_users', 'categories', 'menu_items', 'dining_tables', 'orders', 'service_pings', 'audit_logs']
      : ['staff_users', 'categories', 'menu_items', 'dining_tables', 'orders', 'service_pings'];

    if (!allowedTables.includes(table)) {
      return res.status(400).json({ error: 'Invalid or restricted export table.' });
    }

    const selectCols = table === 'staff_users'
      ? 'id,shop_id,login_id,name,role,active,created_at' // NEVER export password_hash
      : '*';

    let q = db.from(table).select(selectCols).order('created_at', { ascending: false });
    if (shopFilter && table !== 'shops') {
      q = q.eq('shop_id', shopFilter);
    } else if (shopFilter && table === 'shops') {
      q = q.eq('id', shopFilter);
    }

    const { data, error } = await q.limit(5000);
    if (error) throw error;

    await logAudit(shopFilter, user, 'csv_export', { table, rows: (data || []).length }, getClientIp(req));

    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="restaurant-os-${table}-${stamp}.csv"`);
    return res.status(200).send(toCSV(data || []));
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
