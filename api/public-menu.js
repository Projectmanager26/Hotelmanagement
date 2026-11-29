const { getAdminDB, cleanPhone } = require('./_lib/security');

function currentScheduleSlot() {
  const hr = new Date().getHours();
  if (hr >= 6 && hr < 12) return 'breakfast';
  if (hr >= 12 && hr < 17) return 'lunch';
  return 'dinner';
}

function isWithinHours(openStr, closeStr) {
  if (!openStr || !closeStr) return true;
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const [oh, om] = openStr.split(':').map(Number);
  const [ch, cm] = closeStr.split(':').map(Number);
  const start = (oh || 0) * 60 + (om || 0);
  const end = (ch || 23) * 60 + (cm || 59);
  if (end >= start) return mins >= start && mins <= end;
  return mins >= start || mins <= end;
}

module.exports = async (req, res) => {
  // Allow standalone public website on a custom domain to fetch public read-only menu safely
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const db = getAdminDB();

    // ULTRA-FAST SMART CHECK: Only fetches 2 integers (menu_version, website_version) — zero full menu query!
    if (req.query.check === '1') {
      const { data: v } = await db.from('restaurant_config')
        .select('menu_version,website_version,kitchen_paused,subscription_active,website_config')
        .eq('id', 1).single();
      res.setHeader('Cache-Control', 'no-cache');
      return res.status(200).json({
        menu_version: v?.menu_version || 1,
        website_version: v?.website_version || 1,
        kitchen_paused: Boolean(v?.kitchen_paused),
        website_live: v?.website_config?.enabled !== false
      });
    }

    const mode = String(req.query.mode || 'qr').toLowerCase();
    const isWebsite = mode === 'website';
    const tableName = String(req.query.table || '').trim();
    const phone = cleanPhone(req.query.phone || '');
    const slot = currentScheduleSlot();

    const [bundleRes, custRes] = await Promise.all([
      db.rpc('get_public_menu_bundle', {
        p_table_name: isWebsite ? '' : tableName,
        p_include_unavailable: isWebsite
      }),
      (!isWebsite && phone.length >= 7)
        ? db.from('customers').select('id,name,phone,visits,lifetime_spend,tier').eq('phone', phone).maybeSingle()
        : Promise.resolve({ data: null })
    ]);

    const bundle = bundleRes.data;
    if (bundleRes.error || !bundle || !bundle.config) {
      return res.status(500).json({ error: bundleRes.error?.message || 'Menu bundle unavailable. Run upgrade_v6_1.sql.' });
    }
    if (!bundle.config.subscription_active) {
      return res.status(403).json({ error: 'This restaurant menu is currently unavailable.' });
    }
    if (isWebsite && bundle.config.website_config && bundle.config.website_config.enabled === false) {
      return res.status(200).json({
        website_offline: true,
        config: {
          name: bundle.config.name,
          tagline: bundle.config.tagline,
          logo_emoji: bundle.config.logo_emoji,
          logo_path: bundle.config.logo_path,
          open_time: bundle.config.open_time,
          close_time: bundle.config.close_time,
          website_version: bundle.config.website_version || 1,
          website_refresh_sec: bundle.config.website_refresh_sec || 60
        }
      });
    }

    const cfg = bundle.config;
    const isOpenNow = isWithinHours(cfg.open_time || '11:00', cfg.close_time || '23:00');
    // Public Website shows ALL dishes from DB (even unavailable); QR menu filters by schedule slot
    const visibleItems = isWebsite
      ? (bundle.menu_items || [])
      : (bundle.menu_items || []).filter(m => m.schedule_slot === 'all' || m.schedule_slot === slot);

    const activeCount = bundle.active_tickets || 0;
    const estWaitMins = activeCount <= 2 ? 12 : activeCount <= 5 ? 20 : 30;

    res.setHeader('Cache-Control', 'private, max-age=5, stale-while-revalidate=10');
    return res.status(200).json({
      website_offline: false,
      config: { ...cfg, is_open_now: isOpenNow },
      table: bundle.table,
      session: bundle.session || null,
      customer: custRes.data || null,
      categories: bundle.categories || [],
      menu_items: visibleItems,
      custom_services: bundle.custom_services || [],
      offers: bundle.offers || [],
      table_orders: bundle.table_orders || [],
      session_services: bundle.session_services || [],
      kitchen_load: { active_tickets: activeCount, est_wait_mins: estWaitMins }
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
