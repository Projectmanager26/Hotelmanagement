const { getAdminDB, getClientIp, verifyAuth, logAudit } = require('./_lib/security');

function toCSV(rows) {
  if (!rows || !rows.length) return 'No data available\n';
  const headers = Object.keys(rows[0]);
  const escCell = (val) => {
    if (val === null || val === undefined) return '';
    const str = typeof val === 'object' ? JSON.stringify(val) : String(val);
    return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  return '\uFEFF' + [headers.join(','), ...rows.map(r => headers.map(h => escCell(r[h])).join(','))].join('\r\n');
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const user = verifyAuth(req);
    if (!user || !['superadmin', 'admin', 'manager'].includes(user.role)) {
      return res.status(403).json({ error: 'Admin or Manager permission required.' });
    }
    const db = getAdminDB();
    const table = String(req.query.table || 'orders').toLowerCase();
    const allowed = ['orders', 'table_sessions', 'customers', 'reservations', 'inventory_items', 'menu_items', 'staff_users', 'dining_tables', 'customer_feedback', 'service_pings', 'audit_logs'];
    if (!allowed.includes(table)) return res.status(400).json({ error: 'Invalid table.' });

    const cols = table === 'staff_users' ? 'id,login_id,name,role,assigned_zone,on_duty,active,created_at' : '*';
    const orderCol = table === 'table_sessions' ? 'opened_at' : table === 'inventory_items' ? 'updated_at' : 'created_at';
    const { data, error } = await db.from(table).select(cols).order(orderCol, { ascending: false }).limit(5000);
    if (error) throw error;

    await logAudit(user, 'csv_export', { table, count: (data || []).length }, getClientIp(req));
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="restaurant-os-${table}-${stamp}.csv"`);
    return res.status(200).send(toCSV(data || []));
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
