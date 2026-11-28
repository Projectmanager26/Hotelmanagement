const { createClient } = require('@supabase/supabase-js');
const jwt = require('jsonwebtoken');

let _admin = null;
function getAdminDB() {
  if (_admin) return _admin;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Server misconfigured: Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  _admin = createClient(url, key, { auth: { persistSession: false } });
  return _admin;
}

function getJwtSecret() {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 16) throw new Error('Server misconfigured: JWT_SECRET must be at least 16 characters');
  return s;
}

function pepperPassword(pw) {
  const pepper = process.env.PASSWORD_PEPPER || '';
  return pepper ? `${pw}::${pepper}` : String(pw || '');
}

function getClientIp(req) {
  const xf = req.headers['x-forwarded-for'];
  return (Array.isArray(xf) ? xf[0] : (xf || '')).split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  raw.split(';').forEach(p => {
    const idx = p.indexOf('=');
    if (idx > -1) out[p.slice(0, idx).trim()] = decodeURIComponent(p.slice(idx + 1).trim());
  });
  return out;
}

function setAuthCookie(res, payload) {
  const token = jwt.sign(payload, getJwtSecret(), { expiresIn: '14h' });
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  res.setHeader('Set-Cookie', `ros_v5_token=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=50400${isProd ? '; Secure' : ''}`);
  return token;
}

function clearAuthCookie(res) {
  res.setHeader('Set-Cookie', 'ros_v5_token=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
}

function verifyAuth(req) {
  const cookies = parseCookies(req);
  if (!cookies.ros_v5_token) return null;
  try { return jwt.verify(cookies.ros_v5_token, getJwtSecret()); }
  catch (e) { return null; }
}

function cleanText(str, maxLen = 200) {
  return String(str || '').replace(/[<>]/g, '').trim().slice(0, maxLen);
}

function cleanPhone(str) {
  return String(str || '').replace(/[^0-9+]/g, '').slice(0, 16);
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function checkRateLimit(key, maxHits, windowSec) {
  const db = getAdminDB();
  const now = new Date();
  const { data } = await db.from('rate_limits').select('*').eq('key', key).maybeSingle();
  if (!data) {
    await db.from('rate_limits').insert({ key, hits: 1, window_start: now.toISOString() });
    return { allowed: true };
  }
  const elapsed = (now.getTime() - new Date(data.window_start).getTime()) / 1000;
  if (elapsed > windowSec) {
    await db.from('rate_limits').update({ hits: 1, window_start: now.toISOString() }).eq('key', key);
    return { allowed: true };
  }
  if (data.hits >= maxHits) {
    return { allowed: false, retryAfter: Math.ceil(windowSec - elapsed) };
  }
  await db.from('rate_limits').update({ hits: data.hits + 1 }).eq('key', key);
  return { allowed: true };
}

async function logAudit(actor, action, details, ip) {
  try {
    await getAdminDB().from('audit_logs').insert({
      actor_id: actor?.id || null,
      actor_name: actor?.name || 'Guest',
      actor_role: actor?.role || 'public',
      action,
      details: details || {},
      ip_address: ip || ''
    });
  } catch (e) {}
}

function computeTier(spend, tiers) {
  const list = Array.isArray(tiers) && tiers.length ? [...tiers].sort((a, b) => Number(b.min_spend || 0) - Number(a.min_spend || 0)) : [];
  for (const t of list) {
    if (Number(spend || 0) >= Number(t.min_spend || 0)) return t.name;
  }
  return 'Bronze';
}

async function upsertCustomer(db, name, phone, addSpend = 0, tiers = []) {
  const p = cleanPhone(phone);
  if (p.length < 7) return null;
  const { data: existing } = await db.from('customers').select('*').eq('phone', p).maybeSingle();
  if (existing) {
    const newSpend = Number(existing.lifetime_spend || 0) + Number(addSpend || 0);
    const tier = computeTier(newSpend, tiers);
    const { data: upd } = await db.from('customers').update({
      name: cleanText(name || existing.name, 60),
      lifetime_spend: newSpend,
      tier,
      updated_at: new Date().toISOString()
    }).eq('id', existing.id).select().single();
    return upd;
  }
  const tier = computeTier(addSpend, tiers);
  const { data: created } = await db.from('customers').insert({
    name: cleanText(name || 'Guest', 60),
    phone: p,
    visits: 1,
    lifetime_spend: Number(addSpend || 0),
    tier
  }).select().single();
  return created;
}

async function ensureOpenSession(db, table, guestName = 'Guest', guestPhone = '', customerId = null) {
  if (table.active_session_id) {
    const { data: sess } = await db.from('table_sessions').select('*').eq('id', table.active_session_id).eq('status', 'open').maybeSingle();
    if (sess) return sess;
  }
  const { data: created } = await db.from('table_sessions').insert({
    table_id: table.id,
    table_name: table.display_name ? `${table.name} (${table.display_name})` : table.name,
    guest_name: cleanText(guestName || 'Guest', 60),
    guest_phone: cleanPhone(guestPhone),
    customer_id: customerId || null,
    status: 'open'
  }).select().single();
  await db.from('dining_tables').update({ status: 'active', active_session_id: created.id }).eq('id', table.id);
  return created;
}

async function recalcSessionTotal(db, sessionId) {
  if (!sessionId) return null;
  const [ordRes, pingRes] = await Promise.all([
    db.from('orders').select('total,status').eq('session_id', sessionId).neq('status', 'rejected'),
    db.from('service_pings').select('price').eq('session_id', sessionId)
  ]);
  const totalOrders = (ordRes.data || []).reduce((s, o) => s + Number(o.total || 0), 0);
  const totalServices = (pingRes.data || []).reduce((s, p) => s + Number(p.price || 0), 0);
  const grandTotal = totalOrders + totalServices;
  const { data } = await db.from('table_sessions').update({
    total_orders: totalOrders,
    total_services: totalServices,
    grand_total: grandTotal
  }).eq('id', sessionId).select().single();
  return data;
}

module.exports = {
  getAdminDB, pepperPassword, getClientIp, setAuthCookie, clearAuthCookie,
  verifyAuth, cleanText, cleanPhone, haversineMeters, checkRateLimit, logAudit,
  computeTier, upsertCustomer, ensureOpenSession, recalcSessionTotal
};
