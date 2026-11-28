const { getAdminDB, getClientIp, cleanText, checkRateLimit } = require('./_lib/security');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const db = getAdminDB();
    const ip = getClientIp(req);
    const { table_name, ping_type, label } = req.body || {};
    const tName = cleanText(table_name || 'Table', 20);

    const rl = await checkRateLimit(`ping:${tName}:${ip}`, 1, 20);
    if (!rl.allowed) return res.status(429).json({ error: `Staff already notified. Please wait ${rl.retryAfter}s.` });

    const { data: table } = await db.from('dining_tables').select('zone').eq('name', tName).maybeSingle();
    const { data, error } = await db.from('service_pings').insert({
      table_name: tName,
      table_zone: table?.zone || 'Main Hall',
      ping_type: cleanText(ping_type || 'custom', 30),
      label: cleanText(label || 'Call Waiter', 60),
      resolved: false
    }).select().single();

    if (error) throw error;
    return res.status(201).json({ ping: data });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
