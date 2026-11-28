const { getAdminDB, pepperPassword, getClientIp, setAuthCookie, clearAuthCookie, verifyAuth, checkRateLimit, logAudit } = require('./_lib/security');

module.exports = async (req, res) => {
  try {
    const db = getAdminDB();
    const ip = getClientIp(req);

    if (req.method === 'GET') {
      const session = verifyAuth(req);
      if (!session) return res.status(200).json({ authenticated: false });
      return res.status(200).json({ authenticated: true, user: session });
    }

    if (req.method === 'DELETE') {
      clearAuthCookie(res);
      return res.status(200).json({ ok: true });
    }

    // Change Password (Old Password + 2x New Password, min 6 chars)
    if (req.method === 'PUT') {
      const session = verifyAuth(req);
      if (!session) return res.status(401).json({ error: 'Unauthorized.' });
      const rl = await checkRateLimit(`chpass:${session.id}`, 5, 300);
      if (!rl.allowed) return res.status(429).json({ error: `Too many attempts. Wait ${rl.retryAfter}s.` });

      const oldPass = String(req.body?.old_password || '');
      const newPass = String(req.body?.new_password || '');
      const confirmPass = String(req.body?.confirm_password || '');
      if (newPass.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters.' });
      if (newPass !== confirmPass) return res.status(400).json({ error: 'New password and confirmation do not match.' });

      const { data: ok, error } = await db.rpc('change_staff_password', {
        p_user_id: session.id,
        p_old_password: pepperPassword(oldPass),
        p_new_password: pepperPassword(newPass)
      });
      if (error || !ok) return res.status(400).json({ error: 'Old password is incorrect.' });
      await logAudit(session, 'password_changed', {}, ip);
      return res.status(200).json({ ok: true });
    }

    if (req.method === 'POST') {
      const rl = await checkRateLimit(`login:${ip}`, 10, 300);
      if (!rl.allowed) return res.status(429).json({ error: `Too many login attempts. Wait ${rl.retryAfter}s.` });

      const login_id = String(req.body?.login_id || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      if (!login_id || password.length < 6) return res.status(400).json({ error: 'Enter Login ID and Password (min 6 characters).' });

      const { data, error } = await db.rpc('verify_staff_login', {
        p_login_id: login_id,
        p_password: pepperPassword(password)
      });
      if (error || !data || !data.length) {
        await logAudit(null, 'login_failed', { login_id }, ip);
        return res.status(401).json({ error: 'Invalid Login ID or Password.' });
      }

      const user = data[0];
      const { data: cfg } = await db.from('restaurant_config').select('subscription_active,role_config').eq('id', 1).single();

      if (user.role !== 'superadmin' && cfg && !cfg.subscription_active) {
        return res.status(403).json({ error: 'Subscription paused. Please contact Super Admin to renew.' });
      }
      const rc = cfg?.role_config || {};
      if ((user.role === 'chef' && rc.chef_enabled === false) ||
          (user.role === 'waiter' && rc.waiter_enabled === false) ||
          (user.role === 'manager' && rc.manager_enabled === false)) {
        return res.status(403).json({ error: 'This role is currently disabled by Admin.' });
      }

      const payload = { id: user.id, login_id: user.login_id, name: user.name, role: user.role, assigned_zone: user.assigned_zone || 'All' };
      setAuthCookie(res, payload);
      await logAudit(payload, 'login_success', { login_id: user.login_id }, ip);
      return res.status(200).json({ authenticated: true, user: payload });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
