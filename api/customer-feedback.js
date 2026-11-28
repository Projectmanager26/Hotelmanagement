const { getAdminDB, getClientIp, cleanText, checkRateLimit } = require('./_lib/security');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const db = getAdminDB();
    const ip = getClientIp(req);
    const { table_name, guest_name, rating, message } = req.body || {};
    const numRating = Math.min(5, Math.max(1, parseInt(rating, 10) || 5));

    const rl = await checkRateLimit(`fb:${ip}`, 2, 120);
    if (!rl.allowed) return res.status(429).json({ error: 'Feedback already submitted. Thank you!' });

    const { data, error } = await db.from('customer_feedback').insert({
      table_name: cleanText(table_name || 'Guest', 40),
      guest_name: cleanText(guest_name || 'Guest', 60),
      rating: numRating,
      message: cleanText(message, 400)
    }).select().single();

    if (error) throw error;
    return res.status(201).json({ feedback: data });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
