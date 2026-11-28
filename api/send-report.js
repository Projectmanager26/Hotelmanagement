const { getAdminDB, verifyAuth } = require('./_lib/security');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const user = verifyAuth(req);
    if (!user || !['superadmin', 'admin'].includes(user.role)) {
      return res.status(403).json({ error: 'Admin permission required.' });
    }

    const db = getAdminDB();
    const since = new Date(Date.now() - 7 * 86400000).toISOString();
    const [cfgR, ordR, fbR] = await Promise.all([
      db.from('restaurant_config').select('name,currency,mail_config').eq('id', 1).single(),
      db.from('orders').select('total,status,items,rejected_by,rejected_reason,created_at').gte('created_at', since),
      db.from('customer_feedback').select('rating,message').gte('created_at', since)
    ]);

    const cfg = cfgR.data;
    const mc = cfg?.mail_config || {};
    if (!mc.owner_email) return res.status(400).json({ error: 'Please set Owner Email in Mail App Settings first.' });

    const orders = ordR.data || [];
    const valid = orders.filter(o => o.status !== 'rejected');
    const rejected = orders.filter(o => o.status === 'rejected');
    const revenue = valid.reduce((s, o) => s + Number(o.total || 0), 0);
    const fbs = fbR.data || [];
    const avgRating = fbs.length ? (fbs.reduce((s, f) => s + f.rating, 0) / fbs.length).toFixed(1) : 'N/A';

    const reportPayload = {
      restaurant: cfg.name,
      to: mc.owner_email,
      subject: `Weekly Report — ${cfg.name} (${new Date().toISOString().slice(0, 10)})`,
      period_days: 7,
      summary: {
        total_orders: valid.length,
        total_revenue: `${cfg.currency || '₹'}${revenue.toFixed(2)}`,
        rejected_orders: rejected.length,
        avg_rating: avgRating,
        feedback_count: fbs.length
      }
    };

    if (!mc.endpoint_url && mc.provider === 'webhook') {
      return res.status(200).json({
        ok: true,
        preview_only: true,
        message: 'Report generated! Add a Mail App Webhook URL or Resend API Key to deliver emails automatically.',
        report: reportPayload
      });
    }

    if (mc.provider === 'resend' && mc.api_key) {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${mc.api_key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: `${cfg.name} <onboarding@resend.dev>`,
          to: [mc.owner_email],
          subject: reportPayload.subject,
          html: `<h2>${cfg.name} — Weekly Report</h2>
            <p><b>Orders:</b> ${valid.length} | <b>Revenue:</b> ${reportPayload.summary.total_revenue}</p>
            <p><b>Rejected:</b> ${rejected.length} | <b>Avg Rating:</b> ⭐ ${avgRating} (${fbs.length} reviews)</p>`
        })
      });
      if (!resp.ok) throw new Error(`Resend API error (${resp.status})`);
      return res.status(200).json({ ok: true, message: `Weekly report emailed to ${mc.owner_email}!` });
    }

    if (mc.endpoint_url) {
      const resp = await fetch(mc.endpoint_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(mc.api_key ? { 'Authorization': `Bearer ${mc.api_key}` } : {}) },
        body: JSON.stringify(reportPayload)
      });
      if (!resp.ok) throw new Error(`Mail webhook returned ${resp.status}`);
      return res.status(200).json({ ok: true, message: `Weekly report sent via Mail App to ${mc.owner_email}!` });
    }

    return res.status(200).json({ ok: true, report: reportPayload });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
