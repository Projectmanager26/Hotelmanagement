const { getAdminDB, getClientIp, verifyAuth, logAudit } = require('./_lib/security');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const user = verifyAuth(req);
    if (!user || user.role !== 'superadmin') {
      return res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
    }

    const db = getAdminDB();
    const [shops, staff, categories, menu_items, dining_tables, orders, service_pings, audit_logs] = await Promise.all([
      db.from('shops').select('*').order('created_at'),
      db.from('staff_users').select('id,shop_id,name,role,active,created_at').order('created_at'), // excludes pin_hash
      db.from('categories').select('*').order('sort_order'),
      db.from('menu_items').select('*').order('sort_order'),
      db.from('dining_tables').select('*').order('name'),
      db.from('orders').select('*').order('created_at', { ascending: false }),
      db.from('service_pings').select('*').order('created_at', { ascending: false }),
      db.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(500)
    ]);

    await logAudit(null, user, 'db_full_export', { shops_count: (shops.data || []).length }, getClientIp(req));

    const backup = {
      exported_at: new Date().toISOString(),
      exported_by: user.name,
      version: '2.0.0',
      data: {
        shops: shops.data || [],
        staff_users: staff.data || [],
        categories: categories.data || [],
        menu_items: menu_items.data || [],
        dining_tables: dining_tables.data || [],
        orders: orders.data || [],
        service_pings: service_pings.data || [],
        audit_logs: audit_logs.data || []
      }
    };

    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="restaurant-os-backup-${stamp}.json"`);
    return res.status(200).send(JSON.stringify(backup, null, 2));
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
