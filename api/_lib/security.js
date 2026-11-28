const { createClient } = require('@supabase/supabase-js');
const jwt = require('jsonwebtoken');

let _adminClient = null;
function getAdminDB() {
  if (_adminClient) return _adminClient;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('Server misconfigured: Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }
  _adminClient = createClient(url, key, { auth: { persistSession: false } });
  return _adminClient;
}

function getJwtSecret() {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 16) throw new Error('Server misconfigured: JWT_SECRET must be at least 16 chars');
  return s;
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
  const token = jwt.sign(payload, getJwtSecret(), { expiresIn: '12h' });
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  res.setHeader('Set-Cookie', `ros_token=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200${isProd ? '; Secure' : ''}`);
  return token;
}

function clearAuthCookie(res) {
  res.setHeader('Set-Cookie', 'ros_token=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
}

function verifyAuth(req) {
  const cookies = parseCookies(req);
  const token = cookies.ros_token;
  if (!token) return null;
  try {
    return jwt.verify(token, getJwtSecret());
  } catch (e) {
    return null;
  }
}

function cleanText(str, maxLen = 200) {
  return String(str || '').replace(/[<>]/g, '').trim().slice(0, maxLen);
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

async function logAudit(shopId, actor, action, details, ip) {
  try {
    const db = getAdminDB();
    await db.from('audit_logs').insert({
      shop_id: shopId || null,
      actor_id: actor?.id || null,
      actor_role: actor?.role || 'public',
      action,
      details: details || {},
      ip_address: ip || ''
    });
  } catch (e) {
    console.warn('Audit log failed:', e.message);
  }
}

module.exports = {
  getAdminDB, getClientIp, setAuthCookie, clearAuthCookie,
  verifyAuth, cleanText, haversineMeters, checkRateLimit, logAudit
};
