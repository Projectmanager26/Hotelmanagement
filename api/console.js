const { getAdminDB, getClientIp, verifyAuth, cleanText, logAudit } = require('./_lib/security');

module.exports = async (req, res) => {
  try {
    const user = verifyAuth(req);
    if (!user) return res.status(401).json({ error: 'Unauthorized. Please sign in.' });

    const db = getAdminDB();
    const ip = getClientIp(req);
    const isSuper = user.role === 'superadmin';
    const targetShopId = isSuper ? (req.query.shop_id || req.body?.payload?.shop_id || null) : user.shop_id;

    if (req.method === 'GET') {
      const shopsQuery = isSuper
        ? db.from('shops').select('*').order('created_at')
        : db.from('shops').select('*').eq('id', user.shop_id);
      const { data: shops } = await shopsQuery;
      const activeShopId = targetShopId || shops?.[0]?.id || null;

      if (!activeShopId) {
        return res.status(200).json({ user, active_shop_id: null, shops: [], staff_users: [], categories: [], menu_items: [], dining_tables: [], orders: [], service_pings: [] });
      }

      const [staff, cats, items, tables, orders, pings] = await Promise.all([
        db.from('staff_users').select('id,shop_id,login_id,name,role,active,created_at').eq('shop_id', activeShopId).order('created_at'),
        db.from('categories').select('*').eq('shop_id', activeShopId).order('sort_order'),
        db.from('menu_items').select('*').eq('shop_id', activeShopId).order('sort_order'),
        db.from('dining_tables').select('*').eq('shop_id', activeShopId).order('name'),
        db.from('orders').select('*').eq('shop_id', activeShopId).order('created_at', { ascending: false }).limit(150),
        db.from('service_pings').select('*').eq('shop_id', activeShopId).eq('resolved', false).order('created_at', { ascending: false })
      ]);

      return res.status(200).json({
        user,
        active_shop_id: activeShopId,
        shops: shops || [],
        staff_users: staff.data || [],
        categories: cats.data || [],
        menu_items: items.data || [],
        dining_tables: tables.data || [],
        orders: orders.data || [],
        service_pings: pings.data || []
      });
    }

    if (req.method === 'POST') {
      const { action, payload = {} } = req.body || {};
      const shopId = isSuper ? (payload.shop_id || targetShopId) : user.shop_id;
      const isAdmin = isSuper || user.role === 'admin';

      if (action === 'setOrderStatus') {
        const allowed = ['new', 'prep', 'ready', 'served', 'paid', 'cancelled'];
        if (!allowed.includes(payload.status)) return res.status(400).json({ error: 'Invalid status' });
        const patch = { status: payload.status };
        const now = new Date().toISOString();
        if (payload.status === 'prep') patch.prep_started_at = now;
        if (payload.status === 'ready') patch.ready_at = now;
        if (payload.status === 'served') patch.served_at = now;
        if (payload.status === 'paid') patch.paid_at = now;
        const { data, error } = await db.from('orders').update(patch).eq('id', payload.id).eq('shop_id', shopId).select().single();
        if (error) throw error;
        if (['paid', 'cancelled'].includes(payload.status)) {
          await logAudit(shopId, user, `order_${payload.status}`, { order_code: data.order_code, total: data.total }, ip);
        }
        return res.status(200).json({ order: data });
      }

      if (action === 'resolvePing') {
        await db.from('service_pings').update({ resolved: true }).eq('id', payload.id).eq('shop_id', shopId);
        return res.status(200).json({ ok: true });
      }

      if (action === 'createPosOrder') {
        const { data: shop } = await db.from('shops').select('*').eq('id', shopId).single();
        const { data: dbItems } = await db.from('menu_items').select('id,name,price,emoji').eq('shop_id', shopId).in('id', payload.items.map(i => i.id));
        const verified = [];
        let subtotal = 0;
        for (const reqI of payload.items) {
          const real = (dbItems || []).find(m => m.id === reqI.id);
          if (!real) continue;
          const qty = Math.max(1, parseInt(reqI.qty, 10) || 1);
          verified.push({ id: real.id, name: real.name, emoji: real.emoji, price: Number(real.price), qty });
          subtotal += Number(real.price) * qty;
        }
        const tax = Number((subtotal * (Number(shop.tax_rate || 0) / 100)).toFixed(2));
        const svc = Number((subtotal * (Number(shop.service_charge || 0) / 100)).toFixed(2));
        const { data, error } = await db.from('orders').insert({
          order_code: 'ORD-' + Math.floor(1000 + Math.random() * 9000),
          shop_id: shopId,
          table_id: payload.table_id || null,
          table_name: cleanText(payload.table_name || 'Takeaway', 20),
          items: verified, subtotal, tax, service_charge: svc, total: subtotal + tax + svc,
          status: 'new', notes: cleanText(payload.notes, 180), source: 'pos'
        }).select().single();
        if (error) throw error;
        return res.status(201).json({ order: data });
      }

      if (action === 'toggle86') {
        const { data: cur } = await db.from('menu_items').select('available').eq('id', payload.id).eq('shop_id', shopId).single();
        await db.from('menu_items').update({ available: !cur.available }).eq('id', payload.id).eq('shop_id', shopId);
        return res.status(200).json({ ok: true });
      }

      if (!isAdmin) return res.status(403).json({ error: 'Admin permission required.' });

      if (action === 'saveCategory') {
        await db.from('categories').insert({ shop_id: shopId, name: cleanText(payload.name, 60), emoji: cleanText(payload.emoji || '🍽️', 4), sort_order: 99 });
        return res.status(200).json({ ok: true });
      }

      if (action === 'saveItem') {
        if (!payload.id) {
          const [{ data: shop }, { count }] = await Promise.all([
            db.from('shops').select('max_menu_items').eq('id', shopId).single(),
            db.from('menu_items').select('*', { count: 'exact', head: true }).eq('shop_id', shopId)
          ]);
          if (count >= (shop?.max_menu_items || 150)) {
            return res.status(403).json({ error: `Menu limit reached (${shop.max_menu_items} dishes). Ask Super Admin to increase your quota.` });
          }
        }
        const rec = {
          shop_id: shopId, category_id: payload.category_id, name: cleanText(payload.name, 80),
          description: cleanText(payload.description, 200), price: Math.max(0, Number(payload.price) || 0),
          emoji: cleanText(payload.emoji || '🍛', 4), image_url: cleanText(payload.image_url, 300),
          dietary: ['veg', 'nonveg', 'jain'].includes(payload.dietary) ? payload.dietary : 'veg',
          prep_mins: Math.max(1, parseInt(payload.prep_mins, 10) || 15)
        };
        if (payload.id) await db.from('menu_items').update(rec).eq('id', payload.id).eq('shop_id', shopId);
        else await db.from('menu_items').insert({ ...rec, available: true, sort_order: 99 });
        return res.status(200).json({ ok: true });
      }

      if (action === 'deleteItem') {
        await db.from('menu_items').delete().eq('id', payload.id).eq('shop_id', shopId);
        return res.status(200).json({ ok: true });
      }

      if (action === 'saveTable') {
        const [{ data: shop }, { count }] = await Promise.all([
          db.from('shops').select('max_tables').eq('id', shopId).single(),
          db.from('dining_tables').select('*', { count: 'exact', head: true }).eq('shop_id', shopId)
        ]);
        if (count >= (shop?.max_tables || 25)) {
          return res.status(403).json({ error: `Table limit reached (${shop.max_tables} tables). Ask Super Admin to increase your quota.` });
        }
        await db.from('dining_tables').insert({ shop_id: shopId, name: cleanText(payload.name, 20), seats: parseInt(payload.seats, 10) || 4, zone: cleanText(payload.zone || 'Main Hall', 40) });
        return res.status(200).json({ ok: true });
      }

      if (action === 'deleteTable') {
        await db.from('dining_tables').delete().eq('id', payload.id).eq('shop_id', shopId);
        return res.status(200).json({ ok: true });
      }

      if (action === 'saveGeo') {
        await db.from('shops').update({
          geo_lat: Number(payload.geo_lat) || 0, geo_lng: Number(payload.geo_lng) || 0,
          geo_radius_m: Math.max(10, parseInt(payload.geo_radius_m, 10) || 100), geo_enabled: Boolean(payload.geo_enabled)
        }).eq('id', shopId);
        return res.status(200).json({ ok: true });
      }

      if (action === 'saveBranding') {
        await db.from('shops').update({
          name: cleanText(payload.name, 80), shop_type: cleanText(payload.shop_type, 40),
          tagline: cleanText(payload.tagline, 120), logo_emoji: cleanText(payload.logo_emoji || '🍽️', 4),
          logo_url: cleanText(payload.logo_url, 300), accent_color: cleanText(payload.accent_color || '#ff6b35', 16),
          currency: cleanText(payload.currency || '₹', 4), tax_rate: Number(payload.tax_rate) || 0, service_charge: Number(payload.service_charge) || 0
        }).eq('id', shopId);
        return res.status(200).json({ ok: true });
      }

      if (action === 'toggleRole') {
        const { data: s } = await db.from('shops').select('role_config').eq('id', shopId).single();
        const rc = { ...(s.role_config || {}), [payload.key]: Boolean(payload.val) };
        await db.from('shops').update({ role_config: rc }).eq('id', shopId);
        await logAudit(shopId, user, 'role_config_updated', { [payload.key]: payload.val }, ip);
        return res.status(200).json({ ok: true });
      }

      if (action === 'addStaff') {
        const [{ data: shop }, { count }] = await Promise.all([
          db.from('shops').select('max_staff').eq('id', shopId).single(),
          db.from('staff_users').select('*', { count: 'exact', head: true }).eq('shop_id', shopId)
        ]);
        if (count >= (shop?.max_staff || 10)) {
          return res.status(403).json({ error: `Staff limit reached (${shop.max_staff} accounts). Ask Super Admin to increase your quota.` });
        }
        const login_id = cleanText(payload.login_id, 100).toLowerCase();
        const password = String(payload.password || '');
        if (!login_id || password.length < 6) {
          return res.status(400).json({ error: 'Login ID/Email and a password (min 6 chars) are required.' });
        }
        const { error } = await db.rpc('upsert_staff_account', {
          p_shop_id: shopId,
          p_login_id: login_id,
          p_password: password,
          p_name: cleanText(payload.name, 60),
          p_role: ['admin', 'receptionist', 'chef', 'waiter'].includes(payload.role) ? payload.role : 'waiter'
        });
        if (error) throw error;
        await logAudit(shopId, user, 'staff_added', { login_id, role: payload.role }, ip);
        return res.status(200).json({ ok: true });
      }

      if (action === 'deleteStaff') {
        await db.from('staff_users').delete().eq('id', payload.id).eq('shop_id', shopId);
        return res.status(200).json({ ok: true });
      }

      // SUPER ADMIN ONLY: Onboard shop with Owner Email/ID & Password + Limits
      if (action === 'createShop') {
        if (!isSuper) return res.status(403).json({ error: 'Super Admin only.' });
        const owner_login = cleanText(payload.owner_login, 100).toLowerCase();
        const owner_pass = String(payload.owner_password || '');
        if (!payload.name || !owner_login || owner_pass.length < 6) {
          return res.status(400).json({ error: 'Shop name, Owner Email/ID, and Password (min 6 chars) are required.' });
        }
        const slug = cleanText(payload.slug || payload.name, 40).toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const { data: created, error } = await db.from('shops').insert({
          name: cleanText(payload.name, 80), slug, shop_type: cleanText(payload.shop_type || 'Restaurant', 40),
          accent_color: cleanText(payload.accent_color || '#ff6b35', 16), logo_emoji: '🍽️',
          max_staff: Math.max(1, parseInt(payload.max_staff, 10) || 10),
          max_tables: Math.max(1, parseInt(payload.max_tables, 10) || 25),
          max_menu_items: Math.max(5, parseInt(payload.max_menu_items, 10) || 150)
        }).select().single();
        if (error) throw error;

        await db.rpc('upsert_staff_account', {
          p_shop_id: created.id, p_login_id: owner_login, p_password: owner_pass,
          p_name: cleanText(payload.owner_name || `${payload.name} Admin`, 60), p_role: 'admin'
        });
        await db.from('dining_tables').insert({ shop_id: created.id, name: 'T-01', seats: 4, zone: 'Main Hall' });
        await logAudit(created.id, user, 'shop_onboarded', { slug, owner_login }, ip);
        return res.status(201).json({ shop: created });
      }

      // SUPER ADMIN ONLY: Update Quotas / Limits per Restaurant
      if (action === 'updateLimits') {
        if (!isSuper) return res.status(403).json({ error: 'Super Admin only.' });
        await db.from('shops').update({
          max_staff: Math.max(1, parseInt(payload.max_staff, 10) || 10),
          max_tables: Math.max(1, parseInt(payload.max_tables, 10) || 25),
          max_menu_items: Math.max(5, parseInt(payload.max_menu_items, 10) || 150),
          active: payload.active !== undefined ? Boolean(payload.active) : true
        }).eq('id', payload.shop_id);
        await logAudit(payload.shop_id, user, 'limits_updated', payload, ip);
        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ error: 'Unknown action' });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
