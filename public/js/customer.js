/**
 * Restaurant OS Pro v5.0 — Ultra-Fast Full-Screen Customer QR App
 * Features:
 * - Immediate GPS Geofence Gate on QR Open (blocks menu with custom Admin msg & links)
 * - Guest Name & Optional Phone prompt (No password login) + Loyalty Tier Badge + Custom Welcome Msg
 * - Big Confirmation Popups for Orders (with Running Table Total) & Additional Services (with Qty + 60s Cooldown)
 * - Dedicated View Bill tab + Advance Table Reservations + Lazy 3D Viewer + Zero-Interrupt Polling
 */
window.CustomerApp = (function() {
  const CACHE_KEY = 'ros_v5_menu_cache';
  const GUEST_KEY = 'ros_v5_guest';
  const cState = {
    tableName: '',
    data: null,
    catId: null,
    filter: 'all',
    lang: 'en',
    cart: [],
    view: 'menu', // menu | bill | services | reserve | feedback
    fbRating: 5,
    pollTimer: null,
    cdTimer: null,
    modelViewerLoaded: false,
    pendingNotes: '',
    guest: (() => { try { return JSON.parse(localStorage.getItem(GUEST_KEY) || 'null'); } catch(e){ return null; } })(),
    geoChecked: false,
    geoBlockedPayload: null,
    menuVer: 0,
    cooldowns: {} // key -> epoch ms when cooldown ends
  };

  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
  }
  function money(n) { return (cState.data?.config?.currency || '₹') + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 }); }

  function tName(obj) {
    if (!obj) return '';
    if (cState.lang === 'en') return obj.name || '';
    if (obj.translations && obj.translations[cState.lang]?.name) return obj.translations[cState.lang].name;
    if (cState.lang === 'hi' && obj.name_alt) return obj.name_alt;
    return obj.name || '';
  }
  function tDesc(obj) {
    if (!obj) return '';
    if (cState.lang === 'en') return obj.description || '';
    if (obj.translations && obj.translations[cState.lang]?.desc) return obj.translations[cState.lang].desc;
    if (cState.lang === 'hi' && obj.description_alt) return obj.description_alt;
    return obj.description || '';
  }

  function haversineMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toRad = d => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function getGPS() {
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve({});
      navigator.geolocation.getCurrentPosition(
        p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
        () => resolve({}),
        { enableHighAccuracy: true, timeout: 8000 }
      );
    });
  }

  function isUserBusy() {
    const active = document.activeElement;
    if (active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)) return true;
    if (document.getElementById('custCartDrawer')?.classList.contains('open')) return true;
    if (document.getElementById('modal')?.classList.contains('open')) return true;
    return false;
  }

  function renderSkeleton() {
    const screen = document.getElementById('phoneScreen');
    if (!screen) return;
    screen.innerHTML = `
      <div class="cust-hero"><div class="outlet">🍽️ Loading Menu...</div><div class="meta">Table <span class="pill">${esc(cState.tableName || '...')}</span></div></div>
      <div class="cust-body">${'<div class="skel-card"></div>'.repeat(5)}</div>
    `;
  }

  function renderGeoBlock(payload) {
    const cfg = cState.data?.config || {};
    const title = payload?.geo_block_title || cfg.geo_block_title || 'Outside Dining Area';
    const msg = payload?.geo_block_msg || cfg.geo_block_msg || 'Table QR ordering is only available inside the restaurant.';
    const links = Array.isArray(payload?.geo_links) && payload.geo_links.length ? payload.geo_links : (cfg.geo_links || []);
    const distLine = payload?.distance_m ? `<div style="background:rgba(255,71,87,.16);color:#ff6b7a;padding:9px 12px;border-radius:10px;font-size:12.5px;font-weight:700;margin-bottom:14px">📍 You are ${payload.distance_m}m away (Allowed: ${payload.radius_m || cfg.geo_radius_m || 120}m)</div>` : '';

    const screen = document.getElementById('phoneScreen');
    if (!screen) return;
    screen.innerHTML = `
      <div style="height:100%;display:flex;align-items:center;justify-content:center;padding:24px;background:#0b0b0e;color:#fff;text-align:center">
        <div class="geo-block-card">
          <div style="font-size:44px;margin-bottom:10px">📍</div>
          <h3 style="font-size:20px;font-weight:900;margin-bottom:8px">${esc(title)}</h3>
          ${distLine}
          <p style="font-size:13.5px;color:#b4b4c0;line-height:1.5;margin-bottom:18px">${esc(msg)}</p>
          ${links.length ? `<div style="display:flex;flex-direction:column;gap:9px;margin-bottom:14px">
            ${links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-block" style="text-decoration:none">${esc(l.emoji || '🔗')} ${esc(l.label)}</a>`).join('')}
          </div>` : ''}
          <button class="btn btn-ghost btn-sm btn-block" onclick="CustomerApp.retryGeo()">🔄 Check My Location Again</button>
        </div>
      </div>
    `;
  }

  async function enforceEntryGeofence() {
    const cfg = cState.data?.config;
    if (!cfg || !cfg.geo_enabled) { cState.geoBlockedPayload = null; return true; }
    // Skip geofence block only when previewing from Admin console (not fullscreen QR)
    if (!document.getElementById('customerApp')?.classList.contains('fullscreen-qr')) return true;

    const gps = await getGPS();
    if (typeof gps.lat !== 'number' || typeof gps.lng !== 'number') {
      cState.geoBlockedPayload = {
        geo_block_title: cfg.geo_block_title || 'Location Permission Required',
        geo_block_msg: 'Please allow GPS location access to verify you are dining inside the restaurant.',
        geo_links: cfg.geo_links || []
      };
      renderGeoBlock(cState.geoBlockedPayload);
      return false;
    }
    const dist = haversineMeters(gps.lat, gps.lng, cfg.geo_lat, cfg.geo_lng);
    if (dist > cfg.geo_radius_m) {
      cState.geoBlockedPayload = {
        distance_m: Math.round(dist),
        radius_m: cfg.geo_radius_m,
        geo_block_title: cfg.geo_block_title,
        geo_block_msg: cfg.geo_block_msg,
        geo_links: cfg.geo_links || []
      };
      renderGeoBlock(cState.geoBlockedPayload);
      return false;
    }
    cState.geoBlockedPayload = null;
    return true;
  }

  function promptGuestIdentity() {
    if (cState.guest && cState.guest.name) return;
    const cfg = cState.data?.config || {};
    const tbl = cState.data?.table;
    const welcome = tbl?.custom_welcome || cfg.welcome_msg || 'Welcome! Enter your name to start ordering.';
    window.openModalPublic(
      `Welcome to ${cfg.name || 'Our Restaurant'}`,
      `Table ${tbl?.name || cState.tableName}`,
      `
        <div style="background:var(--accent-soft);border:1px solid var(--accent-glow);color:var(--accent);padding:10px 12px;border-radius:11px;font-size:12.5px;font-weight:600;margin-bottom:14px">${esc(welcome)}</div>
        <div class="field"><label>Your Name *</label><input id="gIdName" placeholder="e.g. Rahul" autocomplete="name"></div>
        <div class="field"><label>Phone Number (Optional — unlocks Loyalty Tiers & Advance Reservations)</label><input id="gIdPhone" type="tel" placeholder="e.g. 9876543210" autocomplete="tel"></div>
      `,
      `<button class="btn btn-primary btn-block" onclick="CustomerApp.saveGuestIdentity()">Continue to Menu →</button>`
    );
  }

  async function load(silent = false) {
    if (!silent && !cState.data) {
      try {
        const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
        if (cached && cached.config) {
          cState.data = cached;
          
          if (!cached.config.geo_enabled) render();
        } else renderSkeleton();
      } catch (e) { renderSkeleton(); }
    }
    try {
      const fresh = await API.getPublicMenu(cState.tableName, cState.guest?.phone || '');
      cState.data = fresh;
      cState.tableName = fresh.table?.name || cState.tableName || 'T-01';
      cState.menuVer = fresh.config?.menu_version || 1;
      const lockedTheme = fresh.config?.customer_theme || 'midnight';
      document.getElementById('customerApp')?.setAttribute('data-cust-theme', lockedTheme);
      
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(fresh)); } catch (e) {}

      if (!cState.geoChecked) {
        cState.geoChecked = true;
        const ok = await enforceEntryGeofence();
        if (!ok) return;
        render();
        promptGuestIdentity();
        return;
      }
      if (cState.geoBlockedPayload) return;
      if (silent && isUserBusy()) return;
      render();
    } catch (e) {
      if (!silent && !cState.data) {
        document.getElementById('phoneScreen').innerHTML = `<div style="padding:36px;text-align:center;color:var(--text)"><h3>Unavailable</h3><p style="color:#666;margin-top:8px">${esc(e.message)}</p><button class="btn btn-primary btn-sm" style="margin-top:14px" onclick="CustomerApp.open('${esc(cState.tableName)}')">Retry</button></div>`;
      }
    }
  }

  function cooldownLeft(key) {
    const end = cState.cooldowns[key] || 0;
    return Math.max(0, Math.ceil((end - Date.now()) / 1000));
  }

  function render() {
    if (cState.geoBlockedPayload) { renderGeoBlock(cState.geoBlockedPayload); return; }
    const d = cState.data; if (!d) return;
    const { config, table, session, customer, categories, menu_items, custom_services, table_orders, session_services, kitchen_load } = d;
    const screen = document.getElementById('phoneScreen');

    const langs = Array.isArray(config.languages) && config.languages.length
      ? config.languages
      : [{ code: 'en', label: 'English' }, { code: 'hi', label: config.second_lang_label || 'हिंदी' }];
    const tableDisplay = table ? (table.display_name ? `${table.name} · ${table.display_name}` : table.name) : (cState.tableName || '—');
    const runningTotal = session ? Number(session.grand_total || 0) : table_orders.filter(o => o.status !== 'rejected').reduce((s, o) => s + Number(o.total || 0), 0);

    const hero = `
      <div class="cust-hero">
        <div class="outlet">
          ${config.logo_path ? `<img src="${esc(config.logo_path)}" style="width:30px;height:30px;border-radius:8px;object-fit:cover">` : esc(config.logo_emoji)}
          <span style="flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(config.name)}</span>
          <select onchange="CustomerApp.setLang(this.value)" style="background:var(--panel-2);color:var(--text);border:1px solid var(--line-strong);padding:4px 8px;border-radius:99px;font-size:11px;font-weight:700;outline:none">
            ${langs.map(l => `<option value="${esc(l.code)}" style="color:#111" ${cState.lang===l.code?'selected':''}>🌐 ${esc(l.label)}</option>`).join('')}
          </select>

        </div>
        <div class="meta">
          <span class="pill">Table ${esc(tableDisplay)}</span>
          ${cState.guest?.name ? `<span class="tier-badge">👤 ${esc(cState.guest.name)}${customer?.tier ? ' · ' + esc(customer.tier) : ''}</span>` : ''}
          <span style="font-size:11px;margin-left:auto">⏱ ~${kitchen_load?.est_wait_mins || 15}m</span>
        </div>
      </div>
    `;

    const nav = `
      <div class="cust-nav">
        <button class="${cState.view==='menu'?'active':''}" onclick="CustomerApp.setView('menu')"><span>🍽️</span>Menu</button>
        <button class="${cState.view==='bill'?'active':''}" onclick="CustomerApp.setView('bill')"><span>🧾</span>Bill${runningTotal>0?' ('+money(runningTotal)+')':''}</button>
        <button class="${cState.view==='services'?'active':''}" onclick="CustomerApp.setView('services')"><span>🛎️</span>Services</button>
        <button class="${cState.view==='reserve'?'active':''}" onclick="CustomerApp.setView('reserve')"><span>📅</span>Book</button>
        <button class="${cState.view==='feedback'?'active':''}" onclick="CustomerApp.setView('feedback')"><span>⭐</span>Rate</button>
      </div>
    `;

    // ---- VIEW BILL & ORDERS TAB ----
    if (cState.view === 'bill') {
      screen.innerHTML = `${hero}
        <div class="cust-body" style="padding-bottom:84px;color:var(--text)">
          <div style="background:var(--accent);color:#fff;border-radius:16px;padding:16px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center">
            <div>
              <div style="font-size:11px;opacity:.88;font-weight:700;text-transform:uppercase">Exact Running Table Bill</div>
              <div style="font-size:26px;font-weight:900;letter-spacing:-.8px">${money(runningTotal)}</div>
            </div>
            ${config.show_request_bill_btn ? `<button onclick="CustomerApp.confirmService(null,'bill','Request Bill',0)" style="background:#fff;color:var(--accent);padding:8px 13px;border-radius:10px;font-weight:800;font-size:12px">💳 Request Bill</button>` : ''}
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
            <b style="font-size:14.5px">Table ${esc(tableDisplay)} Orders</b>
            <button class="btn btn-primary btn-xs" onclick="CustomerApp.setView('menu')">+ Order More</button>
          </div>
          ${table_orders.length ? table_orders.map(o => {
            const stMap = { new:['Waiting for Chef','#f59e0b'], prep:['Cooking','#3b82f6'], ready:['Ready','#10b981'], served:['Served','#8b5cf6'], rejected:['Rejected','#ef4444'] };
            const [stLabel, stCol] = stMap[o.status] || [o.status, '#666'];
            return `<div style="background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:13px;margin-bottom:10px">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
                <b>${esc(o.order_code)}</b>
                <span style="background:${stCol};color:#fff;padding:2px 9px;border-radius:20px;font-size:11px;font-weight:800">${stLabel}</span>
              </div>
              ${o.chef_message ? `<div style="background:#eff6ff;color:#1d4ed8;padding:7px 10px;border-radius:8px;font-size:12px;margin-bottom:6px">👨‍🍳 ${esc(o.chef_message)}</div>` : ''}
              ${o.status==='rejected' && o.rejected_reason ? `<div style="background:#fef2f2;color:#b91c1c;padding:7px 10px;border-radius:8px;font-size:12px;margin-bottom:6px">❌ ${esc(o.rejected_reason)}</div>` : ''}
              ${(o.items||[]).map(i => `<div style="display:flex;justify-content:space-between;font-size:12.5px;padding:2px 0;color:var(--text-2)">
                <span>${esc(i.emoji||'🍽️')} ${esc(i.name)} ${i.variant?'('+esc(i.variant)+')':''} × ${i.qty}</span>
                <b>${money(i.price * i.qty)}</b>
              </div>`).join('')}
              <div style="display:flex;justify-content:space-between;margin-top:6px;padding-top:6px;border-top:1px dashed #ddd;font-weight:800;font-size:13px">
                <span>Order Total</span><span style="color:var(--accent)">${money(o.total)}</span>
              </div>
            </div>`;
          }).join('') : '<div style="text-align:center;padding:24px;color:var(--text-3)">No orders placed in this session yet.</div>'}

          ${session_services?.length ? `<div style="background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:13px;margin-top:10px">
            <b style="font-size:13px;display:block;margin-bottom:6px">🛎️ Paid Additional Services</b>
            ${session_services.map(s => `<div style="display:flex;justify-content:space-between;font-size:12.5px;padding:3px 0"><span>${esc(s.label)}</span><b>${money(s.price)}</b></div>`).join('')}
          </div>` : ''}
        </div>${nav}`;
      return;
    }

    // ---- SERVICES TAB (With 60s Cooldown Timer + Qty Prompt) ----
    if (cState.view === 'services') {
      const waiterLeft = cooldownLeft('waiter');
      const billLeft = cooldownLeft('bill');
      screen.innerHTML = `${hero}
        <div class="cust-body" style="color:var(--text)">
          <b style="font-size:15px;display:block;margin-bottom:4px">Quick Table Services</b>
          <p style="font-size:12px;color:var(--text-3);margin-bottom:12px">Tap any service to select quantity & confirm (60s cooldown prevents duplicate requests)</p>
          <div class="svc-grid">
            <button class="svc-btn" ${waiterLeft?'disabled style="opacity:.55"':''} onclick="CustomerApp.confirmService(null,'waiter','Call Waiter',0)">
              ${waiterLeft ? `⏳ Wait ${waiterLeft}s` : '🔔 Call Waiter'}
            </button>
            ${config.show_request_bill_btn ? `<button class="svc-btn" ${billLeft?'disabled style="opacity:.55"':''} onclick="CustomerApp.confirmService(null,'bill','Request Bill',0)">
              ${billLeft ? `⏳ Wait ${billLeft}s` : '💳 Request Bill'}
            </button>` : ''}
            ${custom_services.map(s => {
              const p = Number(s.price || 0);
              const left = cooldownLeft(s.id);
              return `<button class="svc-btn" ${left?'disabled style="opacity:.55;flex-direction:column;gap:3px"':'style="flex-direction:column;gap:3px;padding:12px 8px"'} onclick="CustomerApp.confirmService('${s.id}','custom','${esc(s.label)}',${p})">
                <span>${esc(s.emoji||'🛎️')} ${esc(s.label)}</span>
                <small style="font-size:10.5px;color:${left?'#666':p>0?'var(--accent)':'#10b981'};font-weight:800">${left ? `⏳ Wait ${left}s` : (p > 0 ? money(p)+' each' : 'Free')}</small>
              </button>`;
            }).join('')}
          </div>
        </div>${nav}`;
      return;
    }

    // ---- ADVANCE RESERVATION & LOYALTY TAB ----
    if (cState.view === 'reserve') {
      const tiers = config.loyalty_tiers || [];
      screen.innerHTML = `${hero}
        <div class="cust-body" style="color:var(--text)">
          ${customer ? `<div style="background:linear-gradient(135deg,#1e1b4b,#312e81);color:#fff;border-radius:16px;padding:16px;margin-bottom:14px">
            <div style="font-size:11px;opacity:.8;font-weight:700;text-transform:uppercase">Your Loyalty Status</div>
            <div style="font-size:20px;font-weight:900;margin:2px 0">👑 ${esc(customer.tier)} Member</div>
            <div style="font-size:12px;opacity:.9">Visits: ${customer.visits} · Lifetime Spend: ${money(customer.lifetime_spend)}</div>
          </div>` : `<div style="background:var(--warn-soft);border:1px solid var(--warn);border-radius:14px;padding:12px;margin-bottom:14px;font-size:12px;color:#92400e">✨ Enter your phone number below to unlock <b>Loyalty Tiers</b> (${tiers.map(t=>t.name).join(' → ')}) and Advance Reservations!</div>`}

          <div style="background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:16px">
            <h4 style="font-size:16px;font-weight:900;margin-bottom:10px">📅 Advance Table Reservation</h4>
            <div class="field"><label style="color:var(--text-2)">Guest Name</label><input id="resName" value="${esc(cState.guest?.name || '')}" style="background:var(--panel-2);color:var(--text);border-color:var(--line-strong)"></div>
            <div class="field"><label style="color:var(--text-2)">Phone Number</label><input id="resPhone" type="tel" value="${esc(cState.guest?.phone || '')}" style="background:var(--panel-2);color:var(--text);border-color:var(--line-strong)"></div>
            <div class="form-row">
              <div class="field"><label style="color:var(--text-2)">Guests</label><input id="resSize" type="number" value="2" min="1" max="20" style="background:var(--panel-2);color:var(--text);border-color:var(--line-strong)"></div>
              <div class="field"><label style="color:var(--text-2)">Date & Time</label><input id="resTime" type="datetime-local" style="background:var(--panel-2);color:var(--text);border-color:var(--line-strong)"></div>
            </div>
            <div class="field"><label style="color:var(--text-2)">Special Request (Optional)</label><input id="resNote" placeholder="Birthday, Window seat..." style="background:var(--panel-2);color:var(--text);border-color:var(--line-strong)"></div>
            <button id="resBtn" class="btn btn-primary btn-block" onclick="CustomerApp.submitReservation()">Book Table in Advance</button>
          </div>
        </div>${nav}`;
      return;
    }

    // ---- FEEDBACK TAB ----
    if (cState.view === 'feedback') {
      screen.innerHTML = `${hero}
        <div class="cust-body">
          <div style="background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:20px;text-align:center;color:var(--text)">
            <h4 style="font-size:17px;font-weight:900;margin-bottom:4px">How was your experience?</h4>
            <p style="font-size:12px;color:var(--text-3);margin-bottom:14px">Your feedback goes straight to the restaurant owner</p>
            <div style="display:flex;justify-content:center;gap:6px;margin-bottom:14px">
              ${[1,2,3,4,5].map(n => `<button class="star-btn ${n<=cState.fbRating?'on':''}" onclick="CustomerApp.setRating(${n})">★</button>`).join('')}
            </div>
            <textarea id="custFbMsg" rows="3" placeholder="Optional message or suggestion..." style="width:100%;padding:10px;border:1px solid var(--line-strong);border-radius:10px;background:var(--panel-2);color:var(--text);margin-bottom:12px"></textarea>
            <button class="btn btn-primary btn-block" onclick="CustomerApp.submitFeedback()">Submit Feedback</button>
          </div>
        </div>${nav}`;
      return;
    }

    // ---- MENU TAB ----
    const activeCat = categories.find(c => c.id === cState.catId) || categories[0];
    cState.catId = activeCat?.id || null;
    let items = menu_items.filter(m => !activeCat || m.category_id === activeCat.id);
    if (cState.filter === 'veg') items = menu_items.filter(m => m.dietary === 'veg');
    if (cState.filter === 'nonveg') items = menu_items.filter(m => m.dietary === 'nonveg');
    if (cState.filter === 'jain') items = menu_items.filter(m => m.dietary === 'jain');
    if (cState.filter === 'special') items = menu_items.filter(m => m.is_special);
    if (cState.filter === 'spicy') items = menu_items.filter(m => m.is_spicy);

    const cartCount = cState.cart.reduce((s, l) => s + l.qty, 0);
    const cartSub = cState.cart.reduce((s, l) => s + l.price * l.qty, 0);

    screen.innerHTML = `
      ${hero}
      ${config.kitchen_paused ? `<div style="background:#fef2f2;color:#b91c1c;padding:9px 14px;font-size:12px;font-weight:700;text-align:center">⏸️ ${esc(config.kitchen_pause_msg)}</div>` : ''}
      ${config.enforce_hours && config.is_open_now === false ? `<div style="background:#fef2f2;color:#b91c1c;padding:8px 14px;font-size:12px;font-weight:700;text-align:center">🕒 Currently Closed · Open daily ${esc(config.open_time||'11:00')} – ${esc(config.close_time||'23:00')}</div>` : ''}
      ${(d.offers && d.offers.length) ? `<div style="display:flex;gap:8px;overflow-x:auto;padding:8px 14px;background:var(--panel);border-bottom:1px solid var(--line)">
        ${d.offers.map(o => `<button onclick="navigator.clipboard?.writeText('${esc(o.code)}').catch(()=>{});window.showToast('🎁 Offer code ${esc(o.code)} copied!')" style="flex:none;background:var(--accent-soft);border:1px dashed var(--accent);border-radius:10px;padding:6px 10px;text-align:left;color:var(--text)">
          <div style="font-size:10px;font-weight:800;color:var(--accent)">🎁 ${esc(o.badge)} · ${esc(o.code)}</div>
          <div style="font-size:11px;font-weight:600;max-width:170px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(o.title)}</div>
        </button>`).join('')}
      </div>` : ''}
      <div class="cat-scroll">
        ${categories.map(c => `<button class="cat-pill ${c.id===activeCat?.id && cState.filter==='all'?'active':''}" onclick="CustomerApp.selectCat('${c.id}')">${esc(c.emoji||'🍽️')} ${esc(tName(c))}</button>`).join('')}
      </div>
      <div class="filter-bar">
        ${[['all','All'],['veg','🟢 Veg'],['jain','🟡 Jain'],['nonveg','🔴 Non-Veg'],['special','⭐ Specials'],['spicy','🌶️ Spicy']].map(([k,l]) => `
          <button class="f-chip ${cState.filter===k?'active':''}" onclick="CustomerApp.setFilter('${k}')">${l}</button>
        `).join('')}
      </div>
      <div class="cust-body">
        ${config.banner_path ? `<div style="border-radius:14px;overflow:hidden;margin-bottom:12px;position:relative;height:110px">
          <img src="${esc(config.banner_path)}" loading="lazy" style="width:100%;height:100%;object-fit:cover">
          <div style="position:absolute;inset:0;background:linear-gradient(to top,rgba(0,0,0,.65),transparent);display:flex;align-items:flex-end;padding:10px;color:#fff;font-weight:800;font-size:14px">${esc(config.banner_title || '')}</div>
        </div>` : ''}
        ${items.map(m => {
          const qtyInCart = cState.cart.filter(l => l.id === m.id).reduce((s, l) => s + l.qty, 0);
          return `<div class="menu-item-c" onclick="CustomerApp.tapDish('${m.id}')">
            <div class="mi-emoji">${m.photo_path ? `<img src="${esc(m.photo_path)}" loading="lazy" style="width:100%;height:100%;object-fit:cover;border-radius:12px">` : esc(m.emoji||'🍛')}</div>
            <div style="flex:1;min-width:0;color:var(--text)">
              <div style="font-weight:800;font-size:13.5px;display:flex;align-items:center;gap:5px">
                <span class="veg-dot ${esc(m.dietary)}"></span>
                <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(tName(m))}</span>
                ${m.is_spicy?'<span>🌶️</span>':''}
                ${m.is_special?'<span style="font-size:10px;background:#fef3c7;color:#b45309;padding:1px 5px;border-radius:5px">★</span>':''}
              </div>
              <div style="font-size:11.5px;color:var(--text-3);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${esc(tDesc(m))}</div>
              <div style="display:flex;align-items:center;gap:7px;margin-top:4px;flex-wrap:wrap">
                <b style="color:var(--accent);font-size:13.5px">${money(m.price)}</b>
                ${m.stock_count !== null && m.stock_count <= 5 ? `<span style="font-size:10px;background:#fee2e2;color:#b91c1c;padding:1px 6px;border-radius:5px;font-weight:700">Only ${m.stock_count} left</span>` : ''}
                ${m.model_3d_path ? `<button onclick="event.stopPropagation();CustomerApp.view3D('${esc(m.model_3d_path)}','${esc(tName(m))}')" style="font-size:10.5px;background:#eef2ff;color:#4338ca;padding:2px 7px;border-radius:6px;font-weight:800">🧊 View 3D</button>` : ''}
              </div>
            </div>
            <div class="mi-add">${qtyInCart || '+'}</div>
          </div>`;
        }).join('') || '<div style="text-align:center;padding:30px;color:var(--text-3)">No dishes match this filter.</div>'}
      </div>
      ${cartCount ? `<div class="cart-bar"><button class="cb-btn" onclick="CustomerApp.openCart()"><span>🛒 View Cart (${cartCount})</span><span>${money(cartSub)}</span></button></div>` : ''}
      <div class="cart-drawer" id="custCartDrawer" onclick="if(event.target===this)CustomerApp.closeCart()">
        <div class="cart-panel" style="color:var(--text)">
          <div style="padding:16px 20px 10px;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;align-items:center">
            <h4 style="font-size:16px;font-weight:800;color:var(--text)">🛒 Table ${esc(tableDisplay)} Cart</h4>
            <button onclick="CustomerApp.closeCart()" style="font-size:20px;color:var(--text);padding:4px 8px">✕</button>
          </div>
          <div style="padding:10px 20px;overflow-y:auto;flex:1" id="custCartBody"></div>
          <div style="padding:14px 20px 18px;border-top:1px solid var(--line)" id="custCartFoot"></div>
        </div>
      </div>
      ${nav}
    `;
  }

  function renderCart() {
    const sub = cState.cart.reduce((s, l) => s + l.price * l.qty, 0);
    const upsellIds = new Set();
    cState.cart.forEach(l => {
      const m = cState.data.menu_items.find(x => x.id === l.id);
      (m?.upsell_ids || []).forEach(uid => upsellIds.add(uid));
    });
    const upsells = [...upsellIds].filter(uid => !cState.cart.some(l => l.id === uid))
      .map(uid => cState.data.menu_items.find(x => x.id === uid)).filter(Boolean).slice(0, 3);

    document.getElementById('custCartBody').innerHTML = `
      ${cState.cart.map((l, idx) => `
        <div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--line);color:var(--text)">
          <div style="width:42px;height:42px;border-radius:10px;background:#fff4e6;display:grid;place-items:center;font-size:22px;overflow:hidden;flex:none">
            ${l.photo_path ? `<img src="${esc(l.photo_path)}" style="width:100%;height:100%;object-fit:cover">` : esc(l.emoji||'🍛')}
          </div>
          <div style="flex:1;min-width:0">
            <b style="font-size:13.5px;display:block;color:var(--text)">${esc(l.name)} ${l.variant?'('+esc(l.variant)+')':''}</b>
            ${l.addons?.length?`<div style="font-size:11px;color:var(--text-3)">+ ${l.addons.map(esc).join(', ')}</div>`:''}
            <small style="color:var(--accent);font-weight:700">${money(l.price)}</small>
          </div>
          <button onclick="CustomerApp.qty(${idx},-1)" style="width:30px;height:30px;border-radius:8px;background:var(--panel-2);color:var(--text);font-weight:900;font-size:16px">−</button>
          <b style="min-width:20px;text-align:center;color:var(--text)">${l.qty}</b>
          <button onclick="CustomerApp.qty(${idx},1)" style="width:30px;height:30px;border-radius:8px;background:var(--panel-2);color:var(--text);font-weight:900;font-size:16px">+</button>
        </div>
      `).join('')}
      ${upsells.length ? `<div style="margin-top:12px;background:var(--warn-soft);border:1px solid var(--warn);border-radius:12px;padding:10px;color:var(--text)">
        <div style="font-size:11px;font-weight:800;color:#b45309;margin-bottom:6px">✨ PAIRS WELL WITH</div>
        ${upsells.map(u => `<div style="display:flex;align-items:center;justify-content:space-between;padding:5px 0;font-size:12.5px">
          <span>${esc(u.emoji||'🍽️')} ${esc(tName(u))} · <b>${money(u.price)}</b></span>
          <button class="btn btn-primary btn-xs" onclick="CustomerApp.quickAdd('${u.id}')">+ Add</button>
        </div>`).join('')}
      </div>` : ''}
    `;

    document.getElementById('custCartFoot').innerHTML = `
      <div style="display:flex;justify-content:space-between;font-weight:900;font-size:16px;margin-bottom:10px;color:var(--text)"><span>Cart Total</span><span style="color:var(--accent)">${money(sub)}</span></div>
      <input id="custNotes" value="${esc(cState.pendingNotes)}" oninput="CustomerApp.setNotes(this.value)" placeholder="Cooking notes (optional)..." style="width:100%;padding:10px;border:1px solid var(--line-strong);border-radius:10px;margin-bottom:10px;background:var(--panel-2);color:var(--text)">
      <button class="btn btn-primary btn-block" onclick="CustomerApp.openConfirmOrder()">Review & Confirm Order →</button>
    `;
  }

  function ensureModelViewer() {
    if (cState.modelViewerLoaded) return;
    cState.modelViewerLoaded = true;
    const s = document.createElement('script');
    s.type = 'module';
    s.src = 'https://ajax.googleapis.com/ajax/libs/model-viewer/3.5.0/model-viewer.min.js';
    document.head.appendChild(s);
  }

  return {
    setCustTheme(mode, silent = false) {
      const el = document.getElementById('customerApp');
      if (!el) return;
      const resolved = mode === 'auto'
        ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'midnight' : 'arctic')
        : mode;
      el.setAttribute('data-cust-theme', resolved);
      const sel = document.getElementById('custThemeSel');
      if (sel) sel.value = mode;
      try { localStorage.setItem('ros_v5_cust_theme', mode); } catch(e) {}
      if (!silent) window.showToast && window.showToast('Menu Theme: ' + mode.charAt(0).toUpperCase() + mode.slice(1));
    },
    cycleCustTheme() {
      const modes = ['midnight', 'sunset', 'arctic', 'mocha', 'neon', 'auto'];
      const cur = localStorage.getItem('ros_v5_cust_theme') || 'midnight';
      this.setCustTheme(modes[(modes.indexOf(cur) + 1) % modes.length]);
    },
    open(table) {
      this.setCustTheme(localStorage.getItem('ros_v5_cust_theme') || 'midnight', true);
      cState.tableName = table || '';
      cState.view = 'menu';
      cState.geoChecked = false;
      load(false);
      clearInterval(cState.pollTimer);
      clearInterval(cState.cdTimer);
      cState.pollTimer = setInterval(async () => {
        if (document.visibilityState !== 'visible') return;
        if (cState.view === 'bill') { load(true); return; }
        try {
          const r = await fetch('/api/public-menu?check=1');
          const v = await r.json();
          if (v.menu_version !== cState.menuVer) load(true);
        } catch(e){}
      }, Math.max(10, Number(cState.data?.config?.menu_check_sec || 30)) * 1000);
      cState.cdTimer = setInterval(() => {
        if (cState.view === 'services' && !isUserBusy()) {
          const anyActive = Object.values(cState.cooldowns).some(t => t > Date.now());
          if (anyActive) render();
        }
      }, 1000);
    },
    stop() { clearInterval(cState.pollTimer); clearInterval(cState.cdTimer); },
    async retryGeo() { cState.geoChecked = false; const ok = await enforceEntryGeofence(); if (ok) { render(); promptGuestIdentity(); } },
    saveGuestIdentity() {
      const name = (document.getElementById('gIdName')?.value || '').trim();
      const phone = (document.getElementById('gIdPhone')?.value || '').trim();
      if (!name) return window.showToast('Please enter your name');
      cState.guest = { name, phone };
      try { localStorage.setItem(GUEST_KEY, JSON.stringify(cState.guest)); } catch (e) {}
      closeModal();
      load(true);
    },
    setView(v) { cState.view = v; render(); },
    selectCat(id) { cState.catId = id; cState.filter = 'all'; render(); },
    setFilter(f) { cState.filter = f; render(); },
    setLang(l) { cState.lang = l; render(); },
    setRating(n) { cState.fbRating = n; render(); },
    setNotes(v) { cState.pendingNotes = v; },
    view3D(src, name) {
      ensureModelViewer();
      window.openModalPublic(`🧊 3D Preview: ${name}`, 'Drag to rotate · Pinch to zoom', `
        <model-viewer src="${esc(src)}" camera-controls auto-rotate ar style="width:100%;height:340px;background:#111;border-radius:14px"></model-viewer>
      `, `<button class="btn btn-primary" onclick="closeModal()">Close 3D</button>`);
    },
    tapDish(id) {
      const m = cState.data.menu_items.find(x => x.id === id);
      if (!m) return;
      const hasCustom = (m.variants && m.variants.length) || (m.addons && m.addons.length);
      if (!hasCustom) return this.quickAdd(id);

      window.openModalPublic(tName(m), `Customize your dish · Base ${money(m.price)}`, `
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px;padding:10px;background:var(--surface-2);border-radius:12px">
          <div style="width:52px;height:52px;border-radius:10px;background:var(--surface);display:grid;place-items:center;font-size:26px;overflow:hidden;flex:none">
            ${m.photo_path ? `<img src="${esc(m.photo_path)}" style="width:100%;height:100%;object-fit:cover">` : esc(m.emoji||'🍛')}
          </div>
          <div><b style="font-size:14px">${esc(tName(m))}</b><div class="cell-sub">${esc(tDesc(m))}</div></div>
        </div>
        ${m.variants?.length ? `<div class="field"><label>Choose Variant</label>
          ${m.variants.map((v, i) => `<label class="opt-row">
            <input type="radio" name="cvVar" value="${esc(v.name)}" data-delta="${v.price_delta||0}" ${i===0?'checked':''}>
            <span>${esc(v.name)}</span><b>${v.price_delta>0?'+'+money(v.price_delta):'Included'}</b>
          </label>`).join('')}</div>` : ''}
        ${m.addons?.length ? `<div class="field"><label>Optional Paid Add-ons</label>
          ${m.addons.map(a => `<label class="opt-row">
            <input type="checkbox" class="cvAdd" value="${esc(a.name)}" data-price="${a.price||0}">
            <span>${esc(a.name)}</span><b>+${money(a.price)}</b>
          </label>`).join('')}</div>` : ''}
      `, `<button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="CustomerApp.confirmCustom('${m.id}')">Add to Cart</button>`);
    },
    confirmCustom(id) {
      const m = cState.data.menu_items.find(x => x.id === id);
      const varEl = document.querySelector('input[name="cvVar"]:checked');
      const variant = varEl ? varEl.value : '';
      const delta = varEl ? Number(varEl.dataset.delta || 0) : 0;
      const addonEls = [...document.querySelectorAll('.cvAdd:checked')];
      const addons = addonEls.map(x => x.value);
      const addonPrice = addonEls.reduce((s, x) => s + Number(x.dataset.price || 0), 0);
      const unitPrice = Number(m.price) + delta + addonPrice;
      const key = `${id}|${variant}|${addons.join(',')}`;
      const ex = cState.cart.find(l => l.key === key);
      if (ex) ex.qty++;
      else cState.cart.push({ key, id: m.id, name: tName(m), emoji: m.emoji, photo_path: m.photo_path || '', variant, addons, price: unitPrice, qty: 1 });
      closeModal(); render();
    },
    quickAdd(id) {
      const m = cState.data.menu_items.find(x => x.id === id); if (!m) return;
      const key = `${id}||`;
      const ex = cState.cart.find(l => l.key === key);
      if (ex) ex.qty++;
      else cState.cart.push({ key, id: m.id, name: tName(m), emoji: m.emoji, photo_path: m.photo_path || '', variant: '', addons: [], price: Number(m.price), qty: 1 });
      if (document.getElementById('custCartDrawer')?.classList.contains('open')) renderCart();
      else render();
    },
    openCart() { document.getElementById('custCartDrawer')?.classList.add('open'); renderCart(); },
    closeCart() { document.getElementById('custCartDrawer')?.classList.remove('open'); render(); },
    qty(idx, d) {
      cState.cart[idx].qty += d;
      if (cState.cart[idx].qty <= 0) cState.cart.splice(idx, 1);
      if (!cState.cart.length) this.closeCart(); else renderCart();
    },
    openConfirmOrder() {
      const notesEl = document.getElementById('custNotes');
      if (notesEl) cState.pendingNotes = notesEl.value;
      const sub = cState.cart.reduce((s, l) => s + l.price * l.qty, 0);
      const prevTotal = Number(cState.data?.session?.grand_total || 0);
      const newTableTotal = prevTotal + sub;
      const t = cState.data?.table;
      const tLabel = t ? (t.display_name ? `${t.name} (${t.display_name})` : t.name) : cState.tableName;

      window.openModalPublic(
        '🔔 Confirm Your Order',
        `Table ${tLabel} · Guest: ${cState.guest?.name || 'Guest'}`,
        `
          <div style="background:var(--surface-2);border-radius:14px;padding:14px;margin-bottom:12px">
            ${cState.cart.map(l => `<div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;font-size:13.5px">
              <span><b>${l.qty}×</b> ${esc(l.emoji||'🍛')} ${esc(l.name)} ${l.variant?'('+esc(l.variant)+')':''}</span>
              <b>${money(l.price * l.qty)}</b>
            </div>`).join('')}
            <div style="display:flex;justify-content:space-between;margin-top:8px;padding-top:8px;border-top:1px solid var(--border);font-weight:800;font-size:14px">
              <span>This Order</span><span>${money(sub)}</span>
            </div>
            <div style="display:flex;justify-content:space-between;margin-top:6px;font-weight:900;font-size:16px;color:var(--accent)">
              <span>New Cumulative Table Total</span><span>${money(newTableTotal)}</span>
            </div>
          </div>
          ${cState.pendingNotes ? `<div class="cell-sub" style="margin-bottom:8px">📝 Note: ${esc(cState.pendingNotes)}</div>` : ''}
          <div id="confirmErr" style="color:var(--red);font-size:12.5px;font-weight:700;display:none;margin-top:6px"></div>
        `,
        `
          <button class="btn btn-ghost" onclick="closeModal()">Edit Cart</button>
          <button id="placeOrdBtn" class="btn btn-primary" onclick="CustomerApp.placeOrder()">✅ Confirm & Send Order</button>
        `
      );
    },
    async placeOrder() {
      const btn = document.getElementById('placeOrdBtn');
      const errEl = document.getElementById('confirmErr');
      if (errEl) errEl.style.display = 'none';
      if (btn) { btn.disabled = true; btn.textContent = 'Sending to Kitchen...'; }
      try {
        const gps = cState.data.config.geo_enabled ? await getGPS() : {};
        const res = await API.placeOrder({
          table_name: cState.tableName,
          guest_name: cState.guest?.name || 'Guest',
          guest_phone: cState.guest?.phone || '',
          items: cState.cart.map(i => ({ id: i.id, qty: i.qty, variant: i.variant, addons: i.addons })),
          notes: cState.pendingNotes,
          lat: gps.lat, lng: gps.lng
        });
        cState.cart = [];
        cState.pendingNotes = '';
        closeModal();
        document.getElementById('custCartDrawer')?.classList.remove('open');
        cState.view = 'bill';
        const gTotal = res.session ? money(res.session.grand_total) : '';
        window.showToast(`✅ Order sent! Table Total: ${gTotal}`);
        await load(true);
        render();
      } catch (e) {
        if (e.payload && e.payload.code === 'GEO_BLOCKED') {
          closeModal();
          cState.geoBlockedPayload = e.payload;
          renderGeoBlock(e.payload);
          return;
        }
        if (errEl) { errEl.textContent = '⚠️ ' + e.message; errEl.style.display = 'block'; }
        window.showToast(e.message);
        if (btn) { btn.disabled = false; btn.textContent = '✅ Confirm & Send Order'; }
      }
    },
    // Big Confirmation Popup for Services (with Quantity + 60s Cooldown)
    confirmService(serviceId, pingType, label, unitPrice) {
      const key = serviceId || pingType;
      const left = cooldownLeft(key);
      if (left > 0) return window.showToast(`Please wait ${left}s before requesting again.`);
      const askQty = pingType === 'custom';
      window.openModalPublic(
        `🛎️ Confirm Request: ${label}`,
        unitPrice > 0 ? `Charge: ${money(unitPrice)} per unit` : 'Complimentary Table Service',
        `
          ${askQty ? `<div class="field"><label>Select Quantity</label>
            <div style="display:flex;align-items:center;gap:12px">
              <button class="btn btn-ghost" onclick="const el=document.getElementById('svcQty');el.value=Math.max(1,Number(el.value)-1);CustomerApp.updateSvcTotal(${unitPrice})">−</button>
              <input id="svcQty" type="number" value="1" min="1" max="20" style="text-align:center;font-weight:900;font-size:18px;max-width:90px" oninput="CustomerApp.updateSvcTotal(${unitPrice})">
              <button class="btn btn-ghost" onclick="const el=document.getElementById('svcQty');el.value=Math.min(20,Number(el.value)+1);CustomerApp.updateSvcTotal(${unitPrice})">+</button>
            </div>
          </div>` : `<input type="hidden" id="svcQty" value="1">`}
          <div id="svcTotalBox" style="background:var(--surface-2);padding:12px;border-radius:11px;font-size:14px;font-weight:800;margin-top:8px">
            ${unitPrice > 0 ? `Total Charge: <span style="color:var(--accent)">${money(unitPrice)}</span>` : `Sending <b>${esc(label)}</b> to your waiter.`}
          </div>
        `,
        `<button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
         <button id="svcSendBtn" class="btn btn-primary" onclick="CustomerApp.sendService('${serviceId||''}','${pingType}','${esc(label)}')">✅ Confirm & Send</button>`
      );
    },
    updateSvcTotal(unitPrice) {
      const q = Math.max(1, parseInt(document.getElementById('svcQty')?.value, 10) || 1);
      const box = document.getElementById('svcTotalBox');
      if (box && unitPrice > 0) box.innerHTML = `Total Charge (${q}×): <span style="color:var(--accent)">${money(unitPrice * q)}</span>`;
    },
    async sendService(serviceId, pingType, label) {
      const btn = document.getElementById('svcSendBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Sending...'; }
      const qty = Math.max(1, parseInt(document.getElementById('svcQty')?.value, 10) || 1);
      const key = serviceId || pingType;
      try {
        await API.sendPing({
          table_name: cState.tableName, ping_type: pingType, label,
          service_id: serviceId || null, qty, guest_name: cState.guest?.name || 'Guest'
        });
        cState.cooldowns[key] = Date.now() + 60000;
        closeModal();
        window.showToast(`✅ ${qty > 1 ? qty + '× ' : ''}${label} sent! (60s cooldown active)`);
        load(true);
        render();
      } catch (e) {
        if (e.payload?.retryAfter) cState.cooldowns[key] = Date.now() + (e.payload.retryAfter * 1000);
        window.showToast(e.message);
        closeModal();
        render();
      }
    },
    async submitReservation() {
      const btn = document.getElementById('resBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Booking...'; }
      try {
        const name = document.getElementById('resName')?.value || '';
        const phone = document.getElementById('resPhone')?.value || '';
        const party_size = document.getElementById('resSize')?.value || 2;
        const reserved_for = document.getElementById('resTime')?.value || '';
        const notes = document.getElementById('resNote')?.value || '';
        await API.reserveTable({ guest_name: name, guest_phone: phone, party_size, reserved_for, notes });
        cState.guest = { name, phone };
        try { localStorage.setItem(GUEST_KEY, JSON.stringify(cState.guest)); } catch(e){}
        window.showToast('✅ Reservation submitted! You are now enrolled in Loyalty Tiers.');
        cState.view = 'menu';
        load(true);
      } catch (e) {
        window.showToast(e.message);
        if (btn) { btn.disabled = false; btn.textContent = 'Book Table in Advance'; }
      }
    },
    async submitFeedback() {
      try {
        await API.sendFeedback({
          table_name: cState.tableName, guest_name: cState.guest?.name || 'Guest',
          rating: cState.fbRating, message: document.getElementById('custFbMsg')?.value || ''
        });
        window.showToast('⭐ Thank you for your feedback!');
        cState.view = 'menu'; render();
      } catch (e) { window.showToast(e.message); }
    }
  };
})();
