const { getAdminDB, getClientIp, cleanText, checkRateLimit, ensureOpenSession, recalcSessionTotal } = require('./_lib/security');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const db = getAdminDB();
    const ip = getClientIp(req);
    const { table_name, ping_type, label, service_id, qty = 1, guest_name = 'Guest' } = req.body || {};
    const tName = cleanText(table_name || 'Table', 30);
    const safeQty = Math.min(20, Math.max(1, parseInt(qty, 10) || 1));

    // Strict 60-second cooldown per table + service type to prevent duplicate requests
    const cooldownKey = `ping60:${tName.toLowerCase()}:${service_id || ping_type || 'waiter'}`;
    const rl = await checkRateLimit(cooldownKey, 1, 60);
    if (!rl.allowed) {
      return res.status(429).json({
        error: `Request already sent! Please wait ${rl.retryAfter}s before requesting again.`,
        retryAfter: rl.retryAfter
      });
    }

    const [tableRes, svcRes] = await Promise.all([
      db.from('dining_tables').select('*').ilike('name', tName).maybeSingle(),
      service_id ? db.from('custom_services').select('label,price').eq('id', service_id).maybeSingle() : Promise.resolve({ data: null })
    ]);

    const t = tableRes.data;
    const fullTableLabel = t ? (t.display_name ? `${t.name} (${t.display_name})` : t.name) : tName;
    const baseLabel = svcRes.data ? svcRes.data.label : cleanText(label || 'Call Waiter', 60);
    const unitPrice = svcRes.data ? Number(svcRes.data.price || 0) : 0;
    const totalPrice = unitPrice * safeQty;

    let sessionId = null;
    if (t && (totalPrice > 0 || t.active_session_id)) {
      const sess = await ensureOpenSession(db, t, guest_name);
      sessionId = sess?.id || null;
    }

    const displayLabel = safeQty > 1
      ? `${safeQty}× ${baseLabel}${totalPrice > 0 ? ` (+${totalPrice})` : ''}`
      : `${baseLabel}${totalPrice > 0 ? ` (+${totalPrice})` : ''}`;

    const { data, error } = await db.from('service_pings').insert({
      session_id: sessionId,
      table_id: t?.id || null,
      table_name: fullTableLabel,
      table_zone: t?.zone || 'Main Hall',
      guest_name: cleanText(guest_name, 60),
      ping_type: cleanText(ping_type || 'custom', 30),
      label: displayLabel,
      qty: safeQty,
      unit_price: unitPrice,
      price: totalPrice,
      resolved: false
    }).select().single();

    if (error) throw error;
    const updatedSession = sessionId && totalPrice > 0 ? await recalcSessionTotal(db, sessionId) : null;
    return res.status(201).json({ ping: data, session: updatedSession });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
