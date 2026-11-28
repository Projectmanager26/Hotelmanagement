const { getAdminDB } = require('./_lib/security');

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
    const slot = currentScheduleSlot();

    // Fast path: 1 single Postgres RPC round-trip
    const { data: bundle, error: rpcErr } = await db.rpc('get_public_menu_bundle', { p_table_name: tableName });
    if (!rpcErr && bundle && bundle.config) {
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
        categories: bundle.categories || [],
        menu_items: visibleItems,
        custom_services: bundle.custom_services || [],
        table_orders: bundle.table_orders || [],
        kitchen_load: { active_tickets: activeCount, est_wait_mins: estWaitMins }
      });
    }

    // Fallback if optimize_v4_1.sql hasn't been run yet
    const [cfgRes, catsRes, itemsRes, tablesRes, servicesRes, activeKitchenRes] = await Promise.all([
      db.from('restaurant_config').select('name,tagline,shop_type,logo_emoji,logo_path,banner_path,banner_title,accent_color,currency,second_lang_label,subscription_active,kitchen_paused,kitchen_pause_msg,show_request_bill_btn,geo_enabled,geo_radius_m').eq('id', 1).single(),
      db.from('categories').select('*').order('sort_order'),
      db.from('menu_items').select('*').eq('available', true).order('sort_order'),
      db.from('dining_tables').select('*').order('name'),
      db.from('custom_services').select('*').eq('active', true).order('sort_order'),
      db.from('orders').select('id', { count: 'exact', head: true }).in('status', ['new', 'prep'])
    ]);

    const config = cfgRes.data;
    if (!config || !config.subscription_active) {
      return res.status(403).json({ error: 'This restaurant menu is currently unavailable.' });
    }
    const tables = tablesRes.data || [];
    const table = tables.find(t => t.name.toLowerCase() === tableName.toLowerCase()) || tables[0] || null;
    let tableOrders = [];
    if (table) {
      const { data: ords } = await db.from('orders')
        .select('id,order_code,items,total,status,chef_message,rejected_reason,created_at')
        .eq('table_id', table.id).neq('status', 'completed').order('created_at', { ascending: false }).limit(10);
      tableOrders = ords || [];
    }
    const visibleItems = (itemsRes.data || []).filter(m => (m.schedule_slot === 'all' || m.schedule_slot === slot) && (m.stock_count === null || m.stock_count > 0));
    const activeCount = activeKitchenRes.count || 0;
    return res.status(200).json({
      config, table, categories: catsRes.data || [], menu_items: visibleItems,
      custom_services: servicesRes.data || [], table_orders: tableOrders,
      kitchen_load: { active_tickets: activeCount, est_wait_mins: activeCount <= 2 ? 12 : activeCount <= 5 ? 20 : 30 }
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
