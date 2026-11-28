const { getAdminDB, getClientIp, cleanText, haversineMeters, checkRateLimit } = require('./_lib/security');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const db = getAdminDB();
    const ip = getClientIp(req);
    const { shop_slug, table_name, items, notes, lat, lng } = req.body || {};

    if (!Array.isArray(items) || !items.length || items.length > 40) {
      return res.status(400).json({ error: 'Invalid order items.' });
    }

    const { data: shop } = await db.from('shops').select('*').eq('slug', String(shop_slug || '')).eq('active', true).maybeSingle();
    if (!shop) return res.status(404).json({ error: 'Shop not found.' });

    const { data: table } = await db.from('dining_tables').select('*').eq('shop_id', shop.id).eq('name', String(table_name || '')).maybeSingle();
    if (!table) return res.status(404).json({ error: 'Table not found.' });

    // 1. Server-side Rate Limiter (max 2 orders per 30 seconds per table/IP)
    const rl = await checkRateLimit(`order:${shop.id}:${table.id}:${ip}`, 2, 30);
    if (!rl.allowed) {
      return res.status(429).json({ error: `Please wait ${rl.retryAfter}s before placing another order.` });
    }

    // 2. Server-side Geofence Verification
    if (shop.geo_enabled) {
      if (typeof lat !== 'number' || typeof lng !== 'number') {
        return res.status(403).json({ error: 'GPS location is required to order at this table.' });
      }
      const dist = haversineMeters(lat, lng, shop.geo_lat, shop.geo_lng);
      if (dist > shop.geo_radius_m) {
        return res.status(403).json({ error: `Outside restaurant geofence (${Math.round(dist)}m away; max ${shop.geo_radius_m}m).` });
      }
    }

    // 3. Server-side Price Lookup (NEVER trust browser prices!)
    const itemIds = [...new Set(items.map(i => i.id))];
    const { data: dbItems } = await db.from('menu_items')
      .select('id,name,price,emoji,available')
      .eq('shop_id', shop.id)
      .in('id', itemIds);

    const verifiedItems = [];
    let subtotal = 0;
    for (const reqItem of items) {
      const qty = Math.min(25, Math.max(1, parseInt(reqItem.qty, 10) || 1));
      const real = (dbItems || []).find(m => m.id === reqItem.id && m.available);
      if (!real) return res.status(400).json({ error: 'One or more selected dishes are unavailable.' });
      verifiedItems.push({ id: real.id, name: real.name, emoji: real.emoji, price: Number(real.price), qty });
      subtotal += Number(real.price) * qty;
    }

    const tax = Number((subtotal * (Number(shop.tax_rate || 0) / 100)).toFixed(2));
    const service_charge = Number((subtotal * (Number(shop.service_charge || 0) / 100)).toFixed(2));
    const total = Number((subtotal + tax + service_charge).toFixed(2));
    const order_code = 'ORD-' + Math.floor(1000 + Math.random() * 9000);

    const { data: created, error } = await db.from('orders').insert({
      order_code,
      shop_id: shop.id,
      table_id: table.id,
      table_name: table.name,
      items: verifiedItems,
      subtotal,
      tax,
      service_charge,
      total,
      status: 'new',
      notes: cleanText(notes, 180),
      source: 'qr'
    }).select().single();

    if (error) throw error;
    return res.status(201).json({ order: created });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
