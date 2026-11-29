const { getAdminDB, pepperPassword, getClientIp, verifyAuth, cleanText, cleanPhone, logAudit, upsertCustomer, ensureOpenSession, recalcSessionTotal } = require('./_lib/security');

async function resolveSafeStaffId(db, userId) {
  if (!userId) return null;
  const { data } = await db.from('staff_users').select('id').eq('id', userId).maybeSingle();
  return data ? data.id : null;
}

async function bumpVersion(db, { menu = false, web = false } = {}) {
  try {
    const { data: cfg } = await db.from('restaurant_config').select('menu_version,website_version').eq('id', 1).single();
    const patch = {};
    if (menu) patch.menu_version = (cfg?.menu_version || 1) + 1;
    if (web) patch.website_version = (cfg?.website_version || 1) + 1;
    if (Object.keys(patch).length) await db.from('restaurant_config').update(patch).eq('id', 1);
  } catch (e) {}
}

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
      const scope = String(req.query.scope || 'all').toLowerCase();
      const empty = Promise.resolve({ data: null });

      // Lightweight live poll: ONLY fetches active orders + open pings + tables/sessions (3 tiny queries!)
      if (scope === 'live') {
        const [ordersR, pingsR, tablesR, sessionsR] = await Promise.all([
          db.from('orders').select('*').order('created_at', { ascending: false }).limit(120),
          db.from('service_pings').select('*').eq('resolved', false).order('created_at', { ascending: false }),
          db.from('dining_tables').select('*').order('name'),
          db.from('table_sessions').select('*').eq('status', 'open')
        ]);
        return res.status(200).json({
          scope: 'live',
          orders: ordersR.data || [],
          service_pings: pingsR.data || [],
          dining_tables: tablesR.data || [],
          open_sessions: sessionsR.data || []
        });
      }

      const need = (list) => scope === 'all' || list.includes(scope);
      const [cfgR, meR, staffR, catsR, itemsR, tablesR, sessionsR, servicesR, offersR, ordersR, pingsR, fbR, resR, invR, custR] = await Promise.all([
        db.from('restaurant_config').select('*').eq('id', 1).single(),
        db.from('staff_users').select('id,on_duty,assigned_zone').eq('id', user.id).maybeSingle(),
        need(['staff', 'subscription']) ? db.from('staff_users').select('id,login_id,name,role,assigned_zone,on_duty,last_clock_in,active,created_at').order('created_at') : empty,
        need(['menu', 'counter']) ? db.from('categories').select('*').order('sort_order') : empty,
        need(['menu', 'counter', 'website']) ? db.from('menu_items').select('*').order('sort_order') : empty,
        need(['dashboard', 'matrix', 'tables', 'counter', 'reservations']) ? db.from('dining_tables').select('*').order('name') : empty,
        need(['matrix', 'dashboard']) ? db.from('table_sessions').select('*').eq('status', 'open') : empty,
        need(['services']) ? db.from('custom_services').select('*').order('sort_order') : empty,
        need(['offers', 'website']) ? db.from('offers').select('*').order('sort_order') : empty,
        need(['dashboard', 'kitchen', 'delivery', 'matrix']) ? db.from('orders').select('*').order('created_at', { ascending: false }).limit(200) : empty,
        need(['delivery', 'matrix', 'kitchen']) ? db.from('service_pings').select('*').eq('resolved', false).order('created_at', { ascending: false }) : empty,
        need(['dashboard', 'feedback']) ? db.from('customer_feedback').select('*').order('created_at', { ascending: false }).limit(80) : empty,
        need(['reservations']) ? db.from('reservations').select('*').order('reserved_for', { ascending: true }).limit(80) : empty,
        need(['inventory']) ? db.from('inventory_items').select('*').order('name') : empty,
        (isMgr && need(['customers'])) ? db.from('customers').select('*').order('lifetime_spend', { ascending: false }).limit(150) : empty
      ]);

      const out = {
        scope,
        user: { ...user, on_duty: meR.data?.on_duty || false, assigned_zone: meR.data?.assigned_zone || 'All' },
        config: cfgR.data
      };
      if (staffR.data !== null) out.staff_users = staffR.data;
      if (catsR.data !== null) out.categories = catsR.data;
      if (itemsR.data !== null) out.menu_items = itemsR.data;
      if (tablesR.data !== null) out.dining_tables = tablesR.data;
      if (sessionsR.data !== null) out.open_sessions = sessionsR.data;
      if (servicesR.data !== null) out.custom_services = servicesR.data;
      if (offersR.data !== null) out.offers = offersR.data;
      if (ordersR.data !== null) out.orders = ordersR.data;
      if (pingsR.data !== null) out.service_pings = pingsR.data;
      if (fbR.data !== null) out.feedback = fbR.data;
      if (resR.data !== null) out.reservations = resR.data;
      if (invR.data !== null) out.inventory = invR.data;
      if (custR.data !== null) out.customers = custR.data;
      return res.status(200).json(out);
    }

    if (req.method === 'POST') {
      const { action, payload = {} } = req.body || {};

      // ---- SHIFT CLOCK IN / OUT ----
      if (action === 'toggleDuty') {
        const safeId = await resolveSafeStaffId(db, user.id);
        if (safeId) {
          const nextDuty = Boolean(payload.on_duty);
          await db.from('staff_users').update({
            on_duty: nextDuty,
            ...(nextDuty ? { last_clock_in: new Date().toISOString() } : {})
          }).eq('id', safeId);
          await logAudit(user, nextDuty ? 'clock_in' : 'clock_out', {}, ip);
        }
        return res.status(200).json({ ok: true });
      }

      // ---- ACCEPT ORDER (Fixed orders_chef_id_fkey: verifies staff ID exists!) ----
      if (action === 'acceptOrder') {
        const now = new Date().toISOString();
        const msg = cleanText(payload.message, 200);
        const safeChefId = await resolveSafeStaffId(db, user.id);
        const { data, error } = await db.from('orders').update({
          status: 'prep',
          chef_id: safeChefId,
          chef_name: user.name,
          chef_message: msg,
          prep_started_at: now
        }).eq('id', payload.id).select().single();
        if (error) throw error;
        await logAudit(user, 'order_accepted', { order_code: data.order_code, message: msg }, ip);
        return res.status(200).json({ order: data });
      }

      // ---- REJECT ORDER (Fixed orders_chef_id_fkey + chef_can_reject check + recalc session) ----
      if (action === 'rejectOrder') {
        if (user.role === 'chef') {
          const { data: cfg } = await db.from('restaurant_config').select('chef_can_reject').eq('id', 1).single();
          if (cfg && cfg.chef_can_reject === false) return res.status(403).json({ error: 'Order rejection is disabled by Admin.' });
        }
        const reason = cleanText(payload.reason || 'Unavailable right now', 240);
        const safeChefId = await resolveSafeStaffId(db, user.id);
        const { data, error } = await db.from('orders').update({
          status: 'rejected',
          chef_id: safeChefId,
          chef_name: user.name,
          rejected_by: `${user.name} (${user.role})`,
          rejected_reason: reason
        }).eq('id', payload.id).select().single();
        if (error) throw error;
        if (data.session_id) await recalcSessionTotal(db, data.session_id);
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
        const safeId = await resolveSafeStaffId(db, user.id);
        const patch = { status: payload.status };
        if (payload.status === 'ready') { patch.ready_at = now; if (safeId) { patch.chef_id = safeId; patch.chef_name = user.name; } }
        if (payload.status === 'served') { patch.served_at = now; if (safeId) { patch.waiter_id = safeId; patch.waiter_name = user.name; } }
        if (payload.status === 'completed') { patch.completed_at = now; }
        const { data, error } = await db.from('orders').update(patch).eq('id', payload.id).select().single();
        if (error) throw error;
        return res.status(200).json({ order: data });
      }

      // ---- RESOLVE SERVICE PING ----
      if (action === 'resolvePing') {
        await db.from('service_pings').update({ resolved: true, resolved_by: user.name }).eq('id', payload.id);
        return res.status(200).json({ ok: true });
      }

      // ---- TABLE OPT-IN (Start Fresh Session) ----
      if (action === 'tableOptIn') {
        const { data: table } = await db.from('dining_tables').select('*').eq('id', payload.table_id).single();
        const sess = await ensureOpenSession(db, table, payload.guest_name || 'Walk-in Guest', payload.guest_phone || '');
        await logAudit(user, 'table_opt_in', { table: table.name, session_id: sess.id }, ip);
        return res.status(200).json({ session: sess });
      }

      // ---- TABLE OPT-OUT / MARK CLEANED (Available to Waiter, Manager, Admin, Super Admin) ----
      if (action === 'tableOptOut') {
        const { data: table } = await db.from('dining_tables').select('*').eq('id', payload.table_id).single();
        if (!table) return res.status(404).json({ error: 'Table not found.' });
        const markClean = Boolean(payload.mark_cleaned);
        if (table.active_session_id) {
          const finalSess = await recalcSessionTotal(db, table.active_session_id);
          await db.from('table_sessions').update({
            status: 'closed',
            closed_at: new Date().toISOString(),
            closed_by: `${user.name} (${user.role})`
          }).eq('id', table.active_session_id);
          await db.from('orders').update({ status: 'completed', completed_at: new Date().toISOString() })
            .eq('session_id', table.active_session_id).neq('status', 'rejected');
          await db.from('service_pings').update({ resolved: true, resolved_by: user.name })
            .eq('session_id', table.active_session_id);
          await logAudit(user, 'table_opt_out', { table: table.name, grand_total: finalSess?.grand_total || 0, mark_cleaned: markClean }, ip);
        }
        await db.from('dining_tables').update({
          status: markClean ? 'ready' : 'cleaning',
          active_session_id: null
        }).eq('id', table.id);
        return res.status(200).json({ ok: true });
      }

      if (action === 'markTableReady') {
        await db.from('dining_tables').update({ status: 'ready', active_session_id: null }).eq('id', payload.table_id);
        return res.status(200).json({ ok: true });
      }

      // ---- COUNTER / RECEPTIONIST OR TABLE POS ORDER ----
      if (action === 'createPosOrder' || action === 'createCounterOrder') {
        const isCounter = action === 'createCounterOrder' || !payload.table_id;
        const { data: cfg } = await db.from('restaurant_config').select('loyalty_tiers').eq('id', 1).single();
        const { data: table } = !isCounter ? await db.from('dining_tables').select('*').eq('id', payload.table_id).maybeSingle() : { data: null };
        const { data: dbItems } = await db.from('menu_items').select('*').in('id', (payload.items || []).map(i => i.id));

        const verified = [];
        let subtotal = 0;
        let maxPrep = 10;
        for (const reqI of (payload.items || [])) {
          const real = (dbItems || []).find(m => m.id === reqI.id);
          if (!real) continue;
          const qty = Math.max(1, parseInt(reqI.qty, 10) || 1);
          let unitPrice = Number(real.price);
          if (reqI.variant) {
            const vObj = (real.variants || []).find(v => v.name === reqI.variant);
            if (vObj) unitPrice += Number(vObj.price_delta || 0);
          }
          const addons = [];
          if (Array.isArray(reqI.addons)) {
            for (const an of reqI.addons) {
              const aObj = (real.addons || []).find(a => a.name === an);
              if (aObj) { unitPrice += Number(aObj.price || 0); addons.push(aObj.name); }
            }
          }
          verified.push({ id: real.id, name: real.name, emoji: real.emoji, photo_path: real.photo_path || '', variant: reqI.variant || '', addons, price: unitPrice, qty, checked: false });
          subtotal += unitPrice * qty;
          maxPrep = Math.max(maxPrep, real.prep_mins || 15);
        }
        if (!verified.length) return res.status(400).json({ error: 'Select at least one dish.' });

        const gName = cleanText(payload.guest_name || (isCounter ? 'Counter Guest' : 'Guest'), 60);
        const gPhone = cleanPhone(payload.guest_phone || '');
        const customer = gPhone.length >= 7 ? await upsertCustomer(db, gName, gPhone, subtotal, cfg?.loyalty_tiers || []) : null;
        const session = table ? await ensureOpenSession(db, table, gName, gPhone, customer?.id) : null;

        const tableLabel = table ? (table.display_name ? `${table.name} (${table.display_name})` : table.name) : `COUNTER (${gName})`;
        const { data, error } = await db.from('orders').insert({
          order_code: (isCounter ? 'CNT-' : 'ORD-') + Math.floor(1000 + Math.random() * 9000),
          session_id: session?.id || null,
          table_id: table?.id || null,
          table_name: tableLabel,
          table_zone: table?.zone || 'Counter',
          guest_name: gName,
          guest_phone: gPhone,
          items: verified, subtotal, total: subtotal, status: 'new',
          notes: cleanText(payload.notes, 200),
          source: isCounter ? 'counter' : 'pos',
          target_prep_mins: maxPrep
        }).select().single();
        if (error) throw error;
        if (session) await recalcSessionTotal(db, session.id);
        return res.status(201).json({ order: data });
      }

      // ---- 86 STOCK & LOW-STOCK COUNTER ----
      if (action === 'updateStock') {
        const patch = {};
        if (payload.available !== undefined) patch.available = Boolean(payload.available);
        if (payload.stock_count !== undefined) {
          patch.stock_count = payload.stock_count === '' || payload.stock_count === null ? null : Math.max(0, parseInt(payload.stock_count, 10));
          if (patch.stock_count === 0) patch.available = false;
          if (patch.stock_count > 0) patch.available = true;
        }
        await db.from('menu_items').update(patch).eq('id', payload.id);
        await bumpVersion(db, { menu: true, web: true });
        return res.status(200).json({ ok: true });
      }

      // ---- INVENTORY CRUD ----
      if (action === 'saveInventory') {
        const rec = {
          name: cleanText(payload.name, 80),
          category: cleanText(payload.category || 'Ingredients', 40),
          quantity: Math.max(0, Number(payload.quantity) || 0),
          unit: cleanText(payload.unit || 'kg', 16),
          min_threshold: Math.max(0, Number(payload.min_threshold) || 5),
          updated_at: new Date().toISOString()
        };
        if (payload.id) await db.from('inventory_items').update(rec).eq('id', payload.id);
        else await db.from('inventory_items').insert(rec);
        return res.status(200).json({ ok: true });
      }
      if (action === 'adjustInventory') {
        const { data: it } = await db.from('inventory_items').select('quantity').eq('id', payload.id).single();
        const nextQty = Math.max(0, Number(it?.quantity || 0) + Number(payload.delta || 0));
        await db.from('inventory_items').update({ quantity: nextQty, updated_at: new Date().toISOString() }).eq('id', payload.id);
        return res.status(200).json({ ok: true });
      }
      if (action === 'deleteInventory') {
        await db.from('inventory_items').delete().eq('id', payload.id);
        return res.status(200).json({ ok: true });
      }

      // ---- MANAGER / ADMIN BELOW ----
      if (!isMgr) return res.status(403).json({ error: 'Manager or Admin permission required.' });

      // ---- RESERVATIONS ----
      if (action === 'saveReservation') {
        const table = payload.table_id ? (await db.from('dining_tables').select('id,name').eq('id', payload.table_id).maybeSingle()).data : null;
        await db.from('reservations').insert({
          table_id: table?.id || null,
          table_name: table?.name || 'Any',
          guest_name: cleanText(payload.guest_name, 60),
          guest_phone: cleanPhone(payload.guest_phone),
          party_size: Math.max(1, parseInt(payload.party_size, 10) || 2),
          reserved_for: new Date(payload.reserved_for).toISOString(),
          notes: cleanText(payload.notes, 200),
          status: 'confirmed'
        });
        if (table) await db.from('dining_tables').update({ status: 'reserved', custom_welcome: cleanText(payload.custom_welcome || '', 200) }).eq('id', table.id);
        return res.status(200).json({ ok: true });
      }
      if (action === 'setReservationStatus') {
        const { data: r } = await db.from('reservations').update({ status: payload.status }).eq('id', payload.id).select().single();
        if (r?.table_id && payload.status === 'seated') {
          const { data: t } = await db.from('dining_tables').select('*').eq('id', r.table_id).single();
          if (t) await ensureOpenSession(db, t, r.guest_name, r.guest_phone);
        }
        if (r?.table_id && payload.status === 'cancelled') {
          await db.from('dining_tables').update({ status: 'ready' }).eq('id', r.table_id);
        }
        return res.status(200).json({ ok: true });
      }

      // ---- CUSTOMER DIRECTORY ----
      if (action === 'saveCustomer') {
        const { data: cfg } = await db.from('restaurant_config').select('loyalty_tiers').eq('id', 1).single();
        await upsertCustomer(db, payload.name, payload.phone, Number(payload.add_spend || 0), cfg?.loyalty_tiers || []);
        return res.status(200).json({ ok: true });
      }

      // ---- TABLE TRANSFER & MERGE ----
      if (action === 'transferTable') {
        const { data: dest } = await db.from('dining_tables').select('*').eq('id', payload.to_table_id).single();
        const destLabel = dest.display_name ? `${dest.name} (${dest.display_name})` : dest.name;
        await db.from('orders').update({ table_id: dest.id, table_name: destLabel, table_zone: dest.zone || 'Main Hall' })
          .eq('table_id', payload.from_table_id).in('status', ['new', 'prep', 'ready', 'served']);
        return res.status(200).json({ ok: true });
      }

      // ---- KITCHEN PAUSE ----
      if (action === 'toggleKitchenPause') {
        await db.from('restaurant_config').update({
          kitchen_paused: Boolean(payload.paused),
          kitchen_pause_msg: cleanText(payload.message || 'Kitchen is temporarily paused.', 200)
        }).eq('id', 1);
        return res.status(200).json({ ok: true });
      }

      // ---- DRAG-AND-DROP REORDER ----
      if (action === 'reorder') {
        const tbl = payload.table === 'categories' ? 'categories' : 'menu_items';
        for (let i = 0; i < (payload.ids || []).length; i++) {
          await db.from(tbl).update({ sort_order: i }).eq('id', payload.ids[i]);
        }
        return res.status(200).json({ ok: true });
      }

      // ---- CATEGORIES & MENU ITEMS ----
      if (action === 'saveCategory') {
        const rec = {
          name: cleanText(payload.name, 60),
          name_alt: cleanText(payload.name_alt, 60),
          translations: payload.translations && typeof payload.translations === 'object' ? payload.translations : {},
          emoji: cleanText(payload.emoji || '🍽️', 4)
        };
        if (payload.id) await db.from('categories').update(rec).eq('id', payload.id);
        else await db.from('categories').insert({ ...rec, sort_order: 99 });
        await bumpVersion(db, { menu: true, web: true });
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
          if (count >= (cfg?.max_menu_items || 200)) return res.status(403).json({ error: `Menu limit reached (${cfg.max_menu_items} dishes).` });
        }
        const rec = {
          category_id: payload.category_id,
          name: cleanText(payload.name, 90),
          name_alt: cleanText(payload.name_alt, 90),
          description: cleanText(payload.description, 260),
          description_alt: cleanText(payload.description_alt, 260),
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
        await bumpVersion(db, { menu: true, web: true });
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
          zone: cleanText(payload.zone || 'Main Hall', 40),
          custom_welcome: cleanText(payload.custom_welcome || '', 200),
          status: 'ready'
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

      // ---- OFFERS MANAGER (Table QR + Public Website) ----
      if (action === 'saveOffer') {
        const rec = {
          title: cleanText(payload.title, 90),
          badge: cleanText(payload.badge || 'OFFER', 30),
          code: cleanText(payload.code || 'SPECIAL', 30).toUpperCase(),
          description: cleanText(payload.description, 260),
          valid_until: payload.valid_until || null,
          active: payload.active !== false
        };
        if (payload.id) await db.from('offers').update(rec).eq('id', payload.id);
        else await db.from('offers').insert({ ...rec, sort_order: 99 });
        await bumpVersion(db, { menu: true, web: true });
        return res.status(200).json({ ok: true });
      }
      if (action === 'toggleOffer') {
        await db.from('offers').update({ active: Boolean(payload.active) }).eq('id', payload.id);
        await bumpVersion(db, { menu: true, web: true });
        return res.status(200).json({ ok: true });
      }
      if (action === 'deleteOffer') {
        await db.from('offers').delete().eq('id', payload.id);
        return res.status(200).json({ ok: true });
      }

      // ---- ADMIN / SUPER ADMIN ONLY ----
      if (!isAdmin) return res.status(403).json({ error: 'Admin permission required.' });

      if (action === 'toggleWebFeatured') {
        await db.from('menu_items').update({ web_featured: Boolean(payload.web_featured) }).eq('id', payload.id);
        await bumpVersion(db, { web: true });
        return res.status(200).json({ ok: true });
      }

      if (action === 'publishWebsiteLive') {
        const { data: cfg } = await db.from('restaurant_config').select('website_config').eq('id', 1).single();
        const nextCfg = { ...(cfg?.website_config || {}), enabled: payload.enabled !== undefined ? Boolean(payload.enabled) : true };
        await db.from('restaurant_config').update({ website_config: nextCfg }).eq('id', 1);
        await bumpVersion(db, { menu: true, web: true });
        return res.status(200).json({ ok: true, enabled: nextCfg.enabled });
      }

      if (action === 'saveWebsiteConfig') {
        await db.from('restaurant_config').update({
          website_refresh_sec: Math.min(600, Math.max(15, parseInt(payload.website_refresh_sec, 10) || 60)),
          website_config: {
            enabled: payload.enabled !== false,
            hero_image: cleanText(payload.hero_image, 400),
            seo_description: cleanText(payload.seo_description, 320),
            phone: cleanText(payload.phone, 40),
            whatsapp: cleanPhone(payload.whatsapp),
            email: cleanText(payload.email, 100),
            address: cleanText(payload.address, 240),
            map_mode: ['query', 'coords', 'embed'].includes(payload.map_mode) ? payload.map_mode : 'query',
            map_query: cleanText(payload.map_query, 180),
            map_lat: cleanText(payload.map_lat, 30),
            map_lng: cleanText(payload.map_lng, 30),
            map_embed: cleanText(payload.map_embed, 500)
          }
        }).eq('id', 1);
        await bumpVersion(db, { web: true });
        return res.status(200).json({ ok: true });
      }

      if (action === 'saveOperations') {
        await db.from('restaurant_config').update({
          open_time: cleanText(payload.open_time || '11:00', 10),
          close_time: cleanText(payload.close_time || '23:00', 10),
          enforce_hours: Boolean(payload.enforce_hours),
          dashboard_refresh_sec: Math.min(300, Math.max(5, parseInt(payload.dashboard_refresh_sec, 10) || 15)),
          website_refresh_sec: Math.min(600, Math.max(15, parseInt(payload.website_refresh_sec, 10) || 60)),
          menu_check_sec: Math.min(300, Math.max(10, parseInt(payload.menu_check_sec, 10) || 30)),
          customer_theme: ['midnight', 'sunset', 'arctic', 'mocha', 'neon'].includes(payload.customer_theme) ? payload.customer_theme : 'midnight'
        }).eq('id', 1);
        await bumpVersion(db, { menu: true, web: true });
        return res.status(200).json({ ok: true });
      }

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
          voice_accent: cleanText(payload.voice_accent || 'en-IN', 16),
          welcome_msg: cleanText(payload.welcome_msg || '', 240),
          show_request_bill_btn: Boolean(payload.show_request_bill_btn),
          ...(Array.isArray(payload.languages) && payload.languages.length ? { languages: payload.languages } : {})
        }).eq('id', 1);
        return res.status(200).json({ ok: true });
      }

      if (action === 'saveMailConfig') {
        await db.from('restaurant_config').update({
          mail_config: {
            enabled: Boolean(payload.enabled),
            provider: cleanText(payload.provider || 'webhook', 20),
            endpoint_url: cleanText(payload.endpoint_url || '', 300),
            api_key: cleanText(payload.api_key || '', 200),
            owner_email: cleanText(payload.owner_email || '', 120),
            report_day: cleanText(payload.report_day || 'Monday', 20),
            include_sales: Boolean(payload.include_sales),
            include_rejections: Boolean(payload.include_rejections),
            include_feedback: Boolean(payload.include_feedback)
          }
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
        if (!login_id || password.length < 6) return res.status(400).json({ error: 'Login ID and password (min 6 characters) required.' });
        const allowedRoles = isSuper ? ['admin', 'manager', 'chef', 'waiter'] : ['manager', 'chef', 'waiter'];
        const role = allowedRoles.includes(payload.role) ? payload.role : 'waiter';
        const { error } = await db.rpc('upsert_staff_account', {
          p_login_id: login_id, p_password: pepperPassword(password), p_name: cleanText(payload.name, 60),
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
