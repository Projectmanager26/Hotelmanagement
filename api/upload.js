const { getAdminDB, verifyAuth } = require('./_lib/security');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const user = verifyAuth(req);
    if (!user || !['superadmin', 'admin', 'manager'].includes(user.role)) {
      return res.status(403).json({ error: 'Admin or Manager permission required to upload media.' });
    }

    const { filename, contentType, base64, folder = 'dishes' } = req.body || {};
    if (!filename || !base64) return res.status(400).json({ error: 'Missing file data.' });

    const ext = String(filename).split('.').pop().toLowerCase();
    const allowedExt = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'glb', 'gltf'];
    if (!allowedExt.includes(ext)) {
      return res.status(400).json({ error: 'Unsupported file type. Use PNG, JPG, WEBP, or 3D GLB/GLTF.' });
    }

    const rawBase64 = base64.includes(',') ? base64.split(',')[1] : base64;
    const buffer = Buffer.from(rawBase64, 'base64');
    if (buffer.length > 4.2 * 1024 * 1024) {
      return res.status(413).json({ error: 'File too large (max 4 MB per upload).' });
    }

    const safeFolder = String(folder).replace(/[^a-z0-9_-]/gi, '');
    const storagePath = `${safeFolder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const mime = ext === 'glb' ? 'model/gltf-binary' : ext === 'gltf' ? 'model/gltf+json' : (contentType || `image/${ext}`);

    const db = getAdminDB();
    const { error } = await db.storage.from('restaurant-media').upload(storagePath, buffer, {
      contentType: mime,
      upsert: false
    });
    if (error) throw error;

    const { data: pub } = db.storage.from('restaurant-media').getPublicUrl(storagePath);
    return res.status(200).json({ path: pub.publicUrl, storage_path: storagePath });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
