const { getAdminDB, getClientIp, verifyAuth, cleanText, logAudit } = require('./_lib/security');

module.exports = async (req, res) => {
  try {
    const user = verifyAuth(req);
    if (!user) return res.status(401).json({ error: 'Unauthorized. Please sign in.' });

    const db = getAdminDB();
    const ip = getClientIp(req);
    const isSuper = user.role === 'superadmin';
    const isAdmin = isSuper || user.role === 'admin';
    const isMgr = isAdmin || user.role === 'manager';

    if (req.method === 'GET') {
      const [cfgR, staffR, catsR, itemsR, tablesR, servicesR, ordersR, pingsR, fbR, auditR] = await Promise.all([
        db.from('restaurant_config').select('*').eq('id', 1).single(),
        db.from('staff_users').select('id,login_id,name,role,assigned_zone,on_duty,last_clock_in,active,created_at').order('created_at'),
        db.from('categories').select('*').order('sort_order'),
        db.from('menu_items').select('*').order('sort_order'),
        db.from('dining_tables').select('*').order('name'),
        db.from('custom_services').select('*').order('sort_order'),
        db.from('orders').select('*').order('created_at', { ascending: false }).limit(250),
        db.from('service_pings').select('*').eq('resolved', false).order('created_at', { ascending: false }),
        db.from('customer_feedback').select('*').order('created_at', { ascending: false }).limit(100),
        isMgr ? db.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: [] })
      ]);

      const me = (staffR.data || []).find(s => s.id === user.id);
      return res.status(200).json({
        user: { ...user, on_duty: me?.on_duty || false, assigned_zone: me?.assigned_zone || 'All' },
        config: cfgR.data,
        staff_users: staffR.data || [],
        categories: catsR.data || [],
        menu_items: itemsR.data || [],
        dining_tables: tablesR.data || [],
        custom_services: servicesR.data || [],
        orders: ordersR.data || [],
        service_pings: pingsR.data || [],
        feedback: fbR.data || [],
        audit_logs: auditR.data || []
      });
    }

    if (req.method === 'POST') {
      const { action, payload = {} } = req.body || {};

      // ---- SHIFT CLOCK IN / CLOCK OUT (All Staff) ----
      if (action === 'toggleDuty') {
        const nextDuty = Boolean(payload.on_duty);
        await db.from('staff_users').update({
          on_duty: nextDuty,
          ...(nextDuty ? { last_clock_in: new Date().toISOString() } : {})
        }).eq('id', user.id);
        await logAudit(user, nextDuty ? 'clock_in' : 'clock_out', {}, ip);
        return res.status(200).json({ ok: true });
      }

      // ---- CHEF ACCEPT ORDER (with optional message) ----
      if (action === 'acceptOrder') {
        const now = new Date().toISOString();
        const msg = cleanText(payload.message, 200);
        const { data, error } = await db.from('orders').update({
          status: 'prep',
          chef_id: user.id,
          chef_name: user.name,
          chef_message: msg,
          prep_started_at: now
        }).eq('id', payload.id).select().single();
        if (error) throw error;
        await logAudit(user, 'order_accepted', { order_code: data.order_code, message: msg }, ip);
        return res.status(200).json({ order: data });
      }

      // ---- CHEF REJECT ORDER (with optional reason + accountability log) ----
      if (action === 'rejectOrder') {
        if (user.role === 'chef') {
          const { data: cfg } = await db.from('restaurant_config').select('chef_can_reject').eq('id', 1).single();
          if (cfg && cfg.chef_can_reject === false) return res.status(403).json({ error: 'Order rejection is disabled by Admin.' });
        }
        const reason = cleanText(payload.reason || 'Unavailable right now', 240);
        const { data, error } = await db.from('orders').update({
          status: 'rejected',
          chef_id: user.id,
          chef_name: user.name,
          rejected_by: `${user.name} (${user.role})`,
          rejected_reason: reason
        }).eq('id', payload.id).select().single();
        if (error) throw error;
        await logAudit(user, 'order_rejected', { order_code: data.order_code, table: data.table_name, reason }, ip);
        return res.status(200).json({ order: data });
      }

      // ---- ITEM-BY-ITEM KITCHEN CHECKOFF ----
      if (action === 'toggleOrderItem') {
        const { data: ord } = await db.from('orders').select('items').eq('id', payload.id).single();
        const items = [...(ord?.items || [])];
        const idx = parseInt(payload.index, 10);
        if (items[idx]) items[idx].checked = !items[idx].checked;
        await db.from('orders').update({ items }).eq('id', payload.id);
        return res.status(200).json({ ok: true });
      }

      // ---- ORDER STATUS ADVANCE (ready -> served -> completed) ----
      if (action === 'setOrderStatus') {
        const allowed = ['ready', 'served', 'completed'];
        if (!allowed.includes(payload.status)) return res.status(400).json({ error: 'Invalid status' });
        const now = new Date().toISOString();
        const patch = { status: payload.status };
        if (payload.status === 'ready') { patch.ready_at = now; if (!payload.skipChef) { patch.chef_id = user.id; patch.chef_name = user.name; } }
        if (payload.status === 'served') { patch.served_at = now; patch.waiter_id = user.id; patch.waiter_name = user.name; }
        if (payload.status === 'completed') { patch.completed_at = now; }
        const { data, error } = await db.from('orders').update(patch).eq('id', payload.id).select().single();
        if (error) throw error;
        if (payload.status === 'completed') await logAudit(user, 'order_completed', { order_code: data.order_code, table: data.table_name }, ip);
        return res.status(200).json({ order: data });
      }

      // ---- RESOLVE SERVICE PING ----
      if (action === 'resolvePing') {
        await db.from('service_pings').update({ resolved: true, resolved_by: user.name }).eq('id', payload.id);
        return res.status(200).json({ ok: true });
      }

      // ---- MANUAL TABLE POS ORDER ----
      if (action === 'createPosOrder') {
        const { data: table } = await db.from('dining_tables').select('*').eq('id', payload.table_id).maybeSingle();
        const { data: dbItems } = await db.from('menu_items').select('*').in('id', payload.items.map(i => i.id));
        const verified = [];
        let subtotal = 0;
        let maxPrep = 10;
        for (const reqI of payload.items) {
          const real = (dbItems || []).find(m => m.id === reqI.id);
          if (!real) continue;
          const qty = Math.max(1, parseInt(reqI.qty, 10) || 1);
          verified.push({ id: real.id, name: real.name, emoji: real.emoji, variant: '', addons: [], price: Number(real.price), qty, checked: false });
          subtotal += Number(real.price) * qty;
          maxPrep = Math.max(maxPrep, real.prep_mins || 15);
        }
        const { data, error } = await db.from('orders').insert({
          order_code: 'ORD-' + Math.floor(1000 + Math.random() * 9000),
          table_id: table?.id || null,
          table_name: table?.name || 'Takeaway',
          table_zone: table?.zone || 'Main Hall',
          items: verified, subtotal, total: subtotal, status: 'new',
          notes: cleanText(payload.notes, 180), source: 'pos', target_prep_mins: maxPrep
        }).select().single();
        if (error) throw error;
        return res.status(201).json({ order: data });
      }

      // ---- CHEF / ADMIN 86 STOCK & LOW-STOCK COUNTER ----
      if (action === 'updateStock') {
        const patch = {};
        if (payload.available !== undefined) patch.available = Boolean(payload.available);
        if (payload.stock_count !== undefined) {
          patch.stock_count = payload.stock_count === '' || payload.stock_count === null ? null : Math.max(0, parseInt(payload.stock_count, 10));
          if (patch.stock_count === 0) patch.available = false;
          if (patch.stock_count > 0) patch.available = true;
        }
        await db.from('menu_items').update(patch).eq('id', payload.id);
        return res.status(200).json({ ok: true });
      }

      // ---- TABLE TRANSFER & MERGE (Manager / Admin) ----
      if (action === 'transferTable') {
        if (!isMgr) return res.status(403).json({ error: 'Manager or Admin required.' });
        const { data: dest } = await db.from('dining_tables').select('*').eq('id', payload.to_table_id).single();
        await db.from('orders').update({ table_id: dest.id, table_name: dest.name, table_zone: dest.zone || 'Main Hall' })
          .eq('table_id', payload.from_table_id)
          .in('status', ['new', 'prep', 'ready', 'served']);
        await logAudit(user, 'table_transfer_merge', { from: payload.from_table_id, to: dest.name }, ip);
        return res.status(200).json({ ok: true });
      }

      // ---- KITCHEN PAUSE SWITCH (Manager / Admin) ----
      if (action === 'toggleKitchenPause') {
        if (!isMgr) return res.status(403).json({ error: 'Manager or Admin required.' });
        await db.from('restaurant_config').update({
          kitchen_paused: Boolean(payload.paused),
          kitchen_pause_msg: cleanText(payload.message || 'Kitchen is temporarily paused.', 200)
        }).eq('id', 1);
        await logAudit(user, 'kitchen_pause_toggle', { paused: payload.paused }, ip);
        return res.status(200).json({ ok: true });
      }

      // ---- DRAG-AND-DROP REORDER (Categories & Dishes) ----
      if (action === 'reorder') {
        const tbl = payload.table === 'categories' ? 'categories' : 'menu_items';
        for (let i = 0; i < (payload.ids || []).length; i++) {
          await db.from(tbl).update({ sort_order: i }).eq('id', payload.ids[i]);
        }
        return res.status(200).json({ ok: true });
      }

      // ---- ADMIN / MANAGER MENU, TABLES, SERVICES ----
      if (!isMgr) return res.status(403).json({ error: 'Manager or Admin permission required.' });

      if (action === 'saveCategory') {
        const rec = {
          name: cleanText(payload.name, 60),
          name_alt: cleanText(payload.name_alt, 60),
          translations: payload.translations && typeof payload.translations === 'object' ? payload.translations : {},
          emoji: cleanText(payload.emoji || '🍽️', 4)
        };
        if (payload.id) await db.from('categories').update(rec).eq('id', payload.id);
        else await db.from('categories').insert({ ...rec, sort_order: 99 });
        return res.status(200).json({ ok: true });
      }
      if (action === 'deleteCategory') {
        await db.from('categories').delete().eq('id', payload.id);
        return res.status(200).json({ ok: true });
      }

      if (action === 'saveItem') {
        if (!payload.id) {
          const [{ data: cfg }, { count }] = await Promise.all([
            db.from('restaurant_config').select('max_menu_items').eq('id', 1).single(),
            db.from('menu_items').select('*', { count: 'exact', head: true })
          ]);
          if (count >= (cfg?.max_menu_items || 200)) {
            return res.status(403).json({ error: `Menu limit reached (${cfg.max_menu_items} dishes).` });
          }
        }
        const rec = {
          category_id: payload.category_id,
          name: cleanText(payload.name, 90),
          name_alt: cleanText(payload.name_alt, 90),
          description: cleanText(payload.description, 220),
          description_alt: cleanText(payload.description_alt, 220),
          translations: payload.translations && typeof payload.translations === 'object' ? payload.translations : {},
          price: Math.max(0, Number(payload.price) || 0),
          emoji: cleanText(payload.emoji || '🍛', 4),
          photo_path: cleanText(payload.photo_path, 400),
          model_3d_path: cleanText(payload.model_3d_path, 400),
          dietary: ['veg', 'nonveg', 'jain'].includes(payload.dietary) ? payload.dietary : 'veg',
          is_spicy: Boolean(payload.is_spicy),
          is_special: Boolean(payload.is_special),
          prep_mins: Math.max(1, parseInt(payload.prep_mins, 10) || 15),
          schedule_slot: ['all', 'breakfast', 'lunch', 'dinner'].includes(payload.schedule_slot) ? payload.schedule_slot : 'all',
          stock_count: payload.stock_count === '' || payload.stock_count === null || payload.stock_count === undefined ? null : Math.max(0, parseInt(payload.stock_count, 10)),
          variants: Array.isArray(payload.variants) ? payload.variants : [],
          addons: Array.isArray(payload.addons) ? payload.addons : [],
          upsell_ids: Array.isArray(payload.upsell_ids) ? payload.upsell_ids : []
        };
        if (payload.id) await db.from('menu_items').update(rec).eq('id', payload.id);
        else await db.from('menu_items').insert({ ...rec, available: true, sort_order: 99 });
        return res.status(200).json({ ok: true });
      }
      if (action === 'deleteItem') {
        await db.from('menu_items').delete().eq('id', payload.id);
        return res.status(200).json({ ok: true });
      }

      if (action === 'saveTable') {
        const [{ data: cfg }, { count }] = await Promise.all([
          db.from('restaurant_config').select('max_tables').eq('id', 1).single(),
          db.from('dining_tables').select('*', { count: 'exact', head: true })
        ]);
        if (count >= (cfg?.max_tables || 40)) return res.status(403).json({ error: `Table limit reached (${cfg.max_tables}).` });
        await db.from('dining_tables').insert({
          name: cleanText(payload.name, 20),
          display_name: cleanText(payload.display_name, 50),
          seats: Math.max(1, parseInt(payload.seats, 10) || 4),
          zone: cleanText(payload.zone || 'Main Hall', 40)
        });
        return res.status(200).json({ ok: true });
      }
      if (action === 'deleteTable') {
        await db.from('dining_tables').delete().eq('id', payload.id);
        return res.status(200).json({ ok: true });
      }

      if (action === 'saveService') {
        await db.from('custom_services').insert({
          label: cleanText(payload.label, 40),
          emoji: cleanText(payload.emoji || '🛎️', 4),
          price: Math.max(0, Number(payload.price) || 0),
          active: true,
          sort_order: 99
        });
        return res.status(200).json({ ok: true });
      }
      if (action === 'deleteService') {
        await db.from('custom_services').delete().eq('id', payload.id);
        return res.status(200).json({ ok: true });
      }

      // ---- ADMIN / SUPER ADMIN ONLY ----
      if (!isAdmin) return res.status(403).json({ error: 'Admin permission required.' });

      if (action === 'saveGeo') {
        await db.from('restaurant_config').update({
          geo_lat: Number(payload.geo_lat) || 0,
          geo_lng: Number(payload.geo_lng) || 0,
          geo_radius_m: Math.max(10, parseInt(payload.geo_radius_m, 10) || 120),
          geo_enabled: Boolean(payload.geo_enabled),
          geo_block_title: cleanText(payload.geo_block_title || 'You Are Outside Our Dining Area', 100),
          geo_block_msg: cleanText(payload.geo_block_msg || 'Table ordering is only available inside the restaurant.', 300),
          geo_links: Array.isArray(payload.geo_links) ? payload.geo_links.slice(0, 10) : []
        }).eq('id', 1);
        return res.status(200).json({ ok: true });
      }

      if (action === 'saveBranding') {
        await db.from('restaurant_config').update({
          name: cleanText(payload.name, 80),
          tagline: cleanText(payload.tagline, 120),
          shop_type: cleanText(payload.shop_type, 50),
          logo_emoji: cleanText(payload.logo_emoji || '🍽️', 4),
          logo_path: cleanText(payload.logo_path, 400),
          banner_path: cleanText(payload.banner_path, 400),
          banner_title: cleanText(payload.banner_title, 80),
          accent_color: cleanText(payload.accent_color || '#ff6b35', 16),
          currency: cleanText(payload.currency || '₹', 4),
          second_lang_label: cleanText(payload.second_lang_label || 'हिंदी', 20),
          show_request_bill_btn: Boolean(payload.show_request_bill_btn),
          ...(payload.chef_can_reject !== undefined ? { chef_can_reject: Boolean(payload.chef_can_reject) } : {}),
          ...(Array.isArray(payload.languages) && payload.languages.length ? { languages: payload.languages } : {})
        }).eq('id', 1);
        return res.status(200).json({ ok: true });
      }

      if (action === 'toggleChefReject') {
        await db.from('restaurant_config').update({ chef_can_reject: Boolean(payload.val) }).eq('id', 1);
        return res.status(200).json({ ok: true });
      }
      if (action === 'toggleRole') {
        const { data: cfg } = await db.from('restaurant_config').select('role_config').eq('id', 1).single();
        const rc = { ...(cfg.role_config || {}), [payload.key]: Boolean(payload.val) };
        await db.from('restaurant_config').update({ role_config: rc }).eq('id', 1);
        await logAudit(user, 'role_config_updated', { [payload.key]: payload.val }, ip);
        return res.status(200).json({ ok: true });
      }

      if (action === 'addStaff') {
        const [{ data: cfg }, { count }] = await Promise.all([
          db.from('restaurant_config').select('max_staff').eq('id', 1).single(),
          db.from('staff_users').select('*', { count: 'exact', head: true }).neq('role', 'superadmin')
        ]);
        if (count >= (cfg?.max_staff || 20)) return res.status(403).json({ error: `Staff limit reached (${cfg.max_staff}).` });
        const login_id = cleanText(payload.login_id, 100).toLowerCase();
        const password = String(payload.password || '');
        if (!login_id || password.length < 4) return res.status(400).json({ error: 'Login ID and password (min 4 chars) required.' });
        const allowedRoles = isSuper ? ['admin', 'manager', 'chef', 'waiter'] : ['manager', 'chef', 'waiter'];
        const role = allowedRoles.includes(payload.role) ? payload.role : 'waiter';
        const { error } = await db.rpc('upsert_staff_account', {
          p_login_id: login_id, p_password: password, p_name: cleanText(payload.name, 60),
          p_role: role, p_zone: cleanText(payload.assigned_zone || 'All', 40)
        });
        if (error) throw error;
        await logAudit(user, 'staff_added', { login_id, role }, ip);
        return res.status(200).json({ ok: true });
      }

      if (action === 'deleteStaff') {
        const { data: target } = await db.from('staff_users').select('role').eq('id', payload.id).single();
        if (target?.role === 'superadmin') return res.status(403).json({ error: 'Cannot delete Super Admin.' });
        await db.from('staff_users').delete().eq('id', payload.id);
        return res.status(200).json({ ok: true });
      }

      // ---- SUPER ADMIN ONLY: SUBSCRIPTION & LIMITS ----
      if (action === 'saveSubscription') {
        if (!isSuper) return res.status(403).json({ error: 'Super Admin only.' });
        await db.from('restaurant_config').update({
          subscription_active: Boolean(payload.subscription_active),
          subscription_expires_at: payload.subscription_expires_at || null,
          max_staff: Math.max(1, parseInt(payload.max_staff, 10) || 20),
          max_tables: Math.max(1, parseInt(payload.max_tables, 10) || 40),
          max_menu_items: Math.max(5, parseInt(payload.max_menu_items, 10) || 200)
        }).eq('id', 1);
        await logAudit(user, 'subscription_updated', payload, ip);
        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ error: 'Unknown action.' });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
