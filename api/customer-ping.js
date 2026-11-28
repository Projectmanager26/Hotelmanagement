const { getAdminDB, getClientIp, checkRateLimit } = require('./_lib/security');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const db = getAdminDB();
    const ip = getClientIp(req);
    const { shop_slug, table_name, ping_type } = req.body || {};

    if (!['waiter', 'bill', 'water'].includes(ping_type)) {
      return res.status(400).json({ error: 'Invalid ping type.' });
    }

    const { data: shop } = await db.from('shops').select('id').eq('slug', String(shop_slug || '')).eq('active', true).maybeSingle();
    if (!shop) return res.status(404).json({ error: 'Shop not found.' });

    const rl = await checkRateLimit(`ping:${shop.id}:${table_name}:${ip}`, 1, 30);
    if (!rl.allowed) {
      return res.status(429).json({ error: `Staff already notified. Wait ${rl.retryAfter}s to ping again.` });
    }

    const { data, error } = await db.from('service_pings').insert({
      shop_id: shop.id,
      table_name: String(table_name || 'Table').slice(0, 20),
      ping_type,
      resolved: false
    }).select().single();

    if (error) throw error;
    return res.status(201).json({ ping: data });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
