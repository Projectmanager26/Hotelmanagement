const { getAdminDB, cleanPhone } = require('./_lib/security');

function currentScheduleSlot() {
  const hr = new Date().getHours();
  if (hr >= 6 && hr < 12) return 'breakfast';
  if (hr >= 12 && hr < 17) return 'lunch';
  return 'dinner';
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const db = getAdminDB();
    const tableName = String(req.query.table || '').trim();
    const phone = cleanPhone(req.query.phone || '');
    const slot = currentScheduleSlot();

    const [bundleRes, custRes] = await Promise.all([
      db.rpc('get_public_menu_bundle', { p_table_name: tableName }),
      phone.length >= 7 ? db.from('customers').select('id,name,phone,visits,lifetime_spend,tier').eq('phone', phone).maybeSingle() : Promise.resolve({ data: null })
    ]);

    const bundle = bundleRes.data;
    if (bundleRes.error || !bundle || !bundle.config) {
      return res.status(500).json({ error: bundleRes.error?.message || 'Menu bundle unavailable. Run schema.sql first.' });
    }
    if (!bundle.config.subscription_active) {
      return res.status(403).json({ error: 'This restaurant menu is currently unavailable.' });
    }

    const visibleItems = (bundle.menu_items || []).filter(m => m.schedule_slot === 'all' || m.schedule_slot === slot);
    const activeCount = bundle.active_tickets || 0;
    const estWaitMins = activeCount <= 2 ? 12 : activeCount <= 5 ? 20 : 30;

    res.setHeader('Cache-Control', 'private, max-age=2, stale-while-revalidate=5');
    return res.status(200).json({
      config: bundle.config,
      table: bundle.table,
      session: bundle.session || null,
      customer: custRes.data || null,
      categories: bundle.categories || [],
      menu_items: visibleItems,
      custom_services: bundle.custom_services || [],
      table_orders: bundle.table_orders || [],
      session_services: bundle.session_services || [],
      kitchen_load: { active_tickets: activeCount, est_wait_mins: estWaitMins }
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
