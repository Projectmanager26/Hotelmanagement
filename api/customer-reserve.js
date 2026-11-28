const { getAdminDB, getClientIp, cleanText, cleanPhone, checkRateLimit, upsertCustomer } = require('./_lib/security');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const db = getAdminDB();
    const ip = getClientIp(req);
    const rl = await checkRateLimit(`res:${ip}`, 3, 180);
    if (!rl.allowed) return res.status(429).json({ error: `Please wait ${rl.retryAfter}s before making another reservation.` });

    const { guest_name, guest_phone, party_size = 2, reserved_for, notes = '' } = req.body || {};
    const name = cleanText(guest_name, 60);
    const phone = cleanPhone(guest_phone);
    if (!name || phone.length < 7 || !reserved_for) {
      return res.status(400).json({ error: 'Name, valid phone number, and date/time are required.' });
    }

    const { data: cfg } = await db.from('restaurant_config').select('loyalty_tiers').eq('id', 1).single();
    const customer = await upsertCustomer(db, name, phone, 0, cfg?.loyalty_tiers || []);

    const { data, error } = await db.from('reservations').insert({
      guest_name: name,
      guest_phone: phone,
      party_size: Math.min(30, Math.max(1, parseInt(party_size, 10) || 2)),
      reserved_for: new Date(reserved_for).toISOString(),
      notes: cleanText(notes, 200),
      status: 'pending'
    }).select().single();

    if (error) throw error;
    return res.status(201).json({ reservation: data, customer });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
