const { getAdminDB, getClientIp, cleanText, checkRateLimit } = require('./_lib/security');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const db = getAdminDB();
    const ip = getClientIp(req);
    const { table_name, ping_type, label, service_id } = req.body || {};
    const tName = cleanText(table_name || 'Table', 30);

    const rl = await checkRateLimit(`ping:${tName}:${ip}`, 2, 20);
    if (!rl.allowed) return res.status(429).json({ error: `Staff already notified. Please wait ${rl.retryAfter}s.` });

    const [tableRes, svcRes] = await Promise.all([
      db.from('dining_tables').select('name,display_name,zone').ilike('name', tName).maybeSingle(),
      service_id ? db.from('custom_services').select('label,price').eq('id', service_id).maybeSingle() : Promise.resolve({ data: null })
    ]);

    const t = tableRes.data;
    const fullTableLabel = t ? (t.display_name ? `${t.name} (${t.display_name})` : t.name) : tName;
    const finalLabel = svcRes.data ? svcRes.data.label : cleanText(label || 'Call Waiter', 60);
    const finalPrice = svcRes.data ? Number(svcRes.data.price || 0) : 0;

    const { data, error } = await db.from('service_pings').insert({
      table_name: fullTableLabel,
      table_zone: t?.zone || 'Main Hall',
      ping_type: cleanText(ping_type || 'custom', 30),
      label: finalPrice > 0 ? `${finalLabel} (+${finalPrice})` : finalLabel,
      price: finalPrice,
      resolved: false
    }).select().single();

    if (error) throw error;
    return res.status(201).json({ ping: data });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
