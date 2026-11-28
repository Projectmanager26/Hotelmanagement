const { getAdminDB } = require('./_lib/security');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const db = getAdminDB();
    const slug = String(req.query.shop || '').trim();
    const tableName = String(req.query.table || '').trim();

    let shopQuery = db.from('shops')
      .select('id,slug,name,tagline,shop_type,logo_emoji,logo_url,accent_color,currency,tax_rate,service_charge,active,geo_enabled,geo_radius_m')
      .eq('active', true);

    if (slug) shopQuery = shopQuery.eq('slug', slug);
    const { data: shops } = await shopQuery.limit(1);
    const shop = shops?.[0];
    if (!shop) return res.status(404).json({ error: 'Shop not found or inactive.' });

    const [catsRes, itemsRes, tablesRes] = await Promise.all([
      db.from('categories').select('id,name,emoji,sort_order').eq('shop_id', shop.id).order('sort_order'),
      db.from('menu_items').select('id,category_id,name,description,price,emoji,image_url,dietary,prep_mins,sort_order').eq('shop_id', shop.id).eq('available', true).order('sort_order'),
      db.from('dining_tables').select('id,name,seats,zone').eq('shop_id', shop.id).order('name')
    ]);

    const tables = tablesRes.data || [];
    const table = tables.find(t => t.name === tableName) || tables[0] || null;

    let activeOrders = [];
    if (table) {
      const { data: ords } = await db.from('orders')
        .select('id,order_code,items,subtotal,tax,service_charge,total,status,created_at')
        .eq('shop_id', shop.id)
        .eq('table_id', table.id)
        .not('status', 'in', '("paid","cancelled")')
        .order('created_at', { ascending: false });
      activeOrders = ords || [];
    }

    return res.status(200).json({
      shop,
      table,
      categories: catsRes.data || [],
      menu_items: itemsRes.data || [],
      active_orders: activeOrders
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
