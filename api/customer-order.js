const { getAdminDB, getClientIp, cleanText, cleanPhone, haversineMeters, checkRateLimit, upsertCustomer, ensureOpenSession, recalcSessionTotal } = require('./_lib/security');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const db = getAdminDB();
    const ip = getClientIp(req);
    const { table_name, items, notes, lat, lng, guest_name, guest_phone } = req.body || {};

    if (!Array.isArray(items) || !items.length || items.length > 40) {
      return res.status(400).json({ error: 'Your cart is empty or invalid.' });
    }

    const itemIds = [...new Set(items.map(i => i.id))];
    const [cfgRes, tableRes, dbItemsRes] = await Promise.all([
      db.from('restaurant_config').select('*').eq('id', 1).single(),
      db.from('dining_tables').select('*').ilike('name', String(table_name || '').trim()).maybeSingle(),
      db.from('menu_items').select('*').in('id', itemIds)
    ]);

    const cfg = cfgRes.data;
    if (!cfg?.subscription_active) return res.status(403).json({ error: 'Ordering is currently unavailable.' });
    if (cfg.kitchen_paused) return res.status(403).json({ error: cfg.kitchen_pause_msg || 'Kitchen is paused right now.' });
    if (cfg.enforce_hours && cfg.open_time && cfg.close_time) {
      const now = new Date();
      const mins = now.getHours() * 60 + now.getMinutes();
      const [oh, om] = cfg.open_time.split(':').map(Number);
      const [ch, cm] = cfg.close_time.split(':').map(Number);
      const start = (oh || 0) * 60 + (om || 0);
      const end = (ch || 23) * 60 + (cm || 59);
      const openNow = end >= start ? (mins >= start && mins <= end) : (mins >= start || mins <= end);
      if (!openNow) return res.status(403).json({ error: `Restaurant is currently closed. Open daily ${cfg.open_time} – ${cfg.close_time}.` });
    }

    let table = tableRes.data;
    if (!table) {
      const { data: firstT } = await db.from('dining_tables').select('*').order('name').limit(1).maybeSingle();
      table = firstT;
    }
    if (!table) return res.status(404).json({ error: 'No tables configured in restaurant.' });

    // Strict per-table + IP rate limiting
    const rl = await checkRateLimit(`order:${table.id}:${ip}`, 3, 25);
    if (!rl.allowed) return res.status(429).json({ error: `Please wait ${rl.retryAfter}s before sending another order.` });

    // Server-side GPS geofencing
    if (cfg.geo_enabled) {
      if (typeof lat !== 'number' || typeof lng !== 'number') {
        return res.status(403).json({
          code: 'GEO_BLOCKED',
          error: 'Location access is required to order at this table.',
          geo_block_title: cfg.geo_block_title,
          geo_block_msg: cfg.geo_block_msg,
          geo_links: cfg.geo_links || []
        });
      }
      const dist = haversineMeters(lat, lng, cfg.geo_lat, cfg.geo_lng);
      if (dist > cfg.geo_radius_m) {
        return res.status(403).json({
          code: 'GEO_BLOCKED',
          distance_m: Math.round(dist),
          radius_m: cfg.geo_radius_m,
          error: `You are ${Math.round(dist)}m away (allowed: ${cfg.geo_radius_m}m).`,
          geo_block_title: cfg.geo_block_title,
          geo_block_msg: cfg.geo_block_msg,
          geo_links: cfg.geo_links || []
        });
      }
    }

    const dbItems = dbItemsRes.data || [];
    const verifiedItems = [];
    const stockUpdates = [];
    let subtotal = 0;
    let maxPrep = 10;

    for (const reqItem of items) {
      const qty = Math.min(20, Math.max(1, parseInt(reqItem.qty, 10) || 1));
      const real = dbItems.find(m => m.id === reqItem.id && m.available);
      if (!real) return res.status(400).json({ error: 'One or more dishes are no longer available.' });
      if (real.stock_count !== null && real.stock_count < qty) {
        return res.status(400).json({ error: `Only ${real.stock_count} left of ${real.name}.` });
      }

      let unitPrice = Number(real.price);
      let variantLabel = '';
      if (reqItem.variant) {
        const vObj = (real.variants || []).find(v => v.name === reqItem.variant);
        if (vObj) { unitPrice += Number(vObj.price_delta || 0); variantLabel = vObj.name; }
      }

      const chosenAddons = [];
      if (Array.isArray(reqItem.addons)) {
        for (const aName of reqItem.addons) {
          const aObj = (real.addons || []).find(a => a.name === aName);
          if (aObj) { unitPrice += Number(aObj.price || 0); chosenAddons.push(aObj.name); }
        }
      }

      maxPrep = Math.max(maxPrep, real.prep_mins || 15);
      subtotal += unitPrice * qty;
      verifiedItems.push({
        id: real.id, name: real.name, emoji: real.emoji, photo_path: real.photo_path || '',
        variant: variantLabel, addons: chosenAddons, price: unitPrice, qty, checked: false
      });

      if (real.stock_count !== null) {
        const nextStock = Math.max(0, real.stock_count - qty);
        stockUpdates.push(db.from('menu_items').update({ stock_count: nextStock, available: nextStock > 0 }).eq('id', real.id));
      }
    }

    const gName = cleanText(guest_name || 'Guest', 60);
    const gPhone = cleanPhone(guest_phone || '');
    const customer = gPhone.length >= 7 ? await upsertCustomer(db, gName, gPhone, subtotal, cfg.loyalty_tiers) : null;
    const session = await ensureOpenSession(db, table, gName, gPhone, customer?.id);

    const fullTableName = table.display_name ? `${table.name} (${table.display_name})` : table.name;
    const order_code = 'ORD-' + Math.floor(1000 + Math.random() * 9000);

    const [createdRes] = await Promise.all([
      db.from('orders').insert({
        order_code, session_id: session.id, table_id: table.id, table_name: fullTableName,
        table_zone: table.zone || 'Main Hall', guest_name: gName, guest_phone: gPhone,
        items: verifiedItems, subtotal, total: subtotal, status: 'new',
        notes: cleanText(notes, 200), source: 'qr', target_prep_mins: maxPrep
      }).select().single(),
      ...stockUpdates
    ]);

    if (createdRes.error) throw createdRes.error;
    const updatedSession = await recalcSessionTotal(db, session.id);

    return res.status(201).json({
      order: createdRes.data,
      session: updatedSession,
      customer
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
