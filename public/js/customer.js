/**
 * Restaurant OS Pro v4.2 — Ultra-Fast, Zero-Interruption Customer QR App
 * Fixes: Never interrupts typing/cart/modals during background sync; high-contrast Cart & Add-on modal with photos;
 * Custom Geofence Out-of-Area Popup with multiple links; Multi-language switcher; Paid Custom Services; Table Name.
 */
window.CustomerApp = (function() {
  const CACHE_KEY = 'ros_v42_menu_cache';
  const cState = {
    tableName: '',
    data: null,
    catId: null,
    filter: 'all',
    lang: 'en',
    cart: [],
    view: 'menu',
    fbRating: 5,
    pollTimer: null,
    modelViewerLoaded: false,
    pendingNotes: ''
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

  async function load(silent = false) {
    if (!silent && !cState.data) {
      try {
        const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
        if (cached && cached.config) {
          cState.data = cached;
          document.documentElement.style.setProperty('--accent', cached.config.accent_color || '#ff6b35');
          render();
        } else {
          renderSkeleton();
        }
      } catch (e) { renderSkeleton(); }
    }
    try {
      const fresh = await API.getPublicMenu(cState.tableName);
      cState.data = fresh;
      cState.tableName = fresh.table?.name || cState.tableName || 'T-01';
      document.documentElement.style.setProperty('--accent', fresh.config.accent_color || '#ff6b35');
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(fresh)); } catch (e) {}

      // CRITICAL FIX: Never wipe DOM while customer is typing, in cart, or in a modal!
      if (silent && isUserBusy()) return;
      render();
    } catch (e) {
      if (!silent && !cState.data) {
        document.getElementById('phoneScreen').innerHTML = `<div style="padding:36px;text-align:center;color:#1a1208"><h3>Unavailable</h3><p style="color:#666;margin-top:8px">${esc(e.message)}</p><button class="btn btn-primary btn-sm" style="margin-top:14px" onclick="CustomerApp.open('${esc(cState.tableName)}')">Retry</button></div>`;
      }
    }
  }

  function showGeoBlockedPopup(payload) {
    const title = payload?.geo_block_title || cState.data?.config?.geo_block_title || 'Outside Dining Area';
    const msg = payload?.geo_block_msg || cState.data?.config?.geo_block_msg || 'Table ordering is only available inside the restaurant.';
    const links = Array.isArray(payload?.geo_links) && payload.geo_links.length
      ? payload.geo_links
      : (cState.data?.config?.geo_links || []);
    const distLine = payload?.distance_m ? `<div style="background:rgba(255,71,87,.14);color:var(--red);padding:8px 12px;border-radius:10px;font-size:12.5px;font-weight:700;margin-bottom:12px">📍 You are ${payload.distance_m}m away (Allowed radius: ${payload.radius_m || 120}m)</div>` : '';

    window.openModalPublic(
      `📍 ${title}`,
      'Geofence Protection Active',
      `
        ${distLine}
        <p style="font-size:13.5px;line-height:1.5;margin-bottom:14px">${esc(msg)}</p>
        ${links.length ? `<div style="display:flex;flex-direction:column;gap:8px">
          ${links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-block" style="text-decoration:none">${esc(l.emoji || '🔗')} ${esc(l.label)}</a>`).join('')}
        </div>` : ''}
      `,
      `<button class="btn btn-ghost" onclick="closeModal()">Close</button>`
    );
  }

  function render() {
    const d = cState.data; if (!d) return;
    const { config, table, categories, menu_items, custom_services, table_orders, kitchen_load } = d;
    const screen = document.getElementById('phoneScreen');
    const langs = Array.isArray(config.languages) && config.languages.length
      ? config.languages
      : [{ code: 'en', label: 'English' }, { code: 'hi', label: config.second_lang_label || 'हिंदी' }];
    const tableDisplay = table ? (table.display_name ? `${table.name} · ${table.display_name}` : table.name) : (cState.tableName || '—');

    const hero = `
      <div class="cust-hero">
        <div class="outlet">
          ${config.logo_path ? `<img src="${esc(config.logo_path)}" style="width:30px;height:30px;border-radius:8px;object-fit:cover">` : esc(config.logo_emoji)}
          <span style="flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(config.name)}</span>
          <select onchange="CustomerApp.setLang(this.value)" style="background:rgba(255,255,255,.22);color:#fff;border:none;padding:4px 8px;border-radius:14px;font-size:11px;font-weight:800;outline:none">
            ${langs.map(l => `<option value="${esc(l.code)}" style="color:#111" ${cState.lang===l.code?'selected':''}>🌐 ${esc(l.label)}</option>`).join('')}
          </select>
        </div>
        <div class="meta">
          Table <span class="pill">${esc(tableDisplay)}</span>
          <span style="font-size:11px">⏱ ~${kitchen_load?.est_wait_mins || 15}m</span>
          <button onclick="CustomerApp.ping('waiter','Call Waiter')" style="margin-left:auto;background:rgba(255,255,255,.25);color:#fff;padding:4px 10px;border-radius:20px;font-size:11px;font-weight:800">🔔 Waiter</button>
        </div>
      </div>
    `;

    const nav = `
      <div class="cust-nav">
        <button class="${cState.view==='menu'?'active':''}" onclick="CustomerApp.setView('menu')"><span>🍽️</span>Menu</button>
        <button class="${cState.view==='orders'?'active':''}" onclick="CustomerApp.setView('orders')"><span>🧾</span>Orders${table_orders.length?' ('+table_orders.length+')':''}</button>
        <button class="${cState.view==='services'?'active':''}" onclick="CustomerApp.setView('services')"><span>🛎️</span>Services</button>
        <button class="${cState.view==='feedback'?'active':''}" onclick="CustomerApp.setView('feedback')"><span>⭐</span>Feedback</button>
      </div>
    `;

    if (cState.view === 'orders') {
      screen.innerHTML = `${hero}
        <div class="cust-body" style="padding-bottom:80px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
            <b style="font-size:15px">Table ${esc(tableDisplay)} Orders</b>
            <button class="btn btn-primary btn-xs" onclick="CustomerApp.setView('menu')">+ Order More</button>
          </div>
          ${table_orders.length ? table_orders.map(o => {
            const stMap = {
              new: ['Waiting for Chef', '#f59e0b'],
              prep: ['Chef Accepted & Cooking', '#3b82f6'],
              ready: ['Ready — Coming to Table', '#10b981'],
              served: ['Served — Enjoy!', '#8b5cf6'],
              rejected: ['Rejected by Kitchen', '#ef4444']
            };
            const [stLabel, stCol] = stMap[o.status] || [o.status, '#666'];
            return `<div style="background:#fff;border:1px solid #ede5d8;border-radius:16px;padding:14px;margin-bottom:12px;color:#1a1208">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
                <b>${esc(o.order_code)}</b>
                <span style="background:${stCol};color:#fff;padding:2px 9px;border-radius:20px;font-size:11px;font-weight:800">${stLabel}</span>
              </div>
              ${o.chef_message ? `<div style="background:#eff6ff;color:#1d4ed8;padding:8px 10px;border-radius:9px;font-size:12px;margin-bottom:8px">👨‍🍳 <b>Chef:</b> ${esc(o.chef_message)}</div>` : ''}
              ${o.status === 'rejected' && o.rejected_reason ? `<div style="background:#fef2f2;color:#b91c1c;padding:8px 10px;border-radius:9px;font-size:12px;margin-bottom:8px">❌ <b>Reason:</b> ${esc(o.rejected_reason)}</div>` : ''}
              ${(o.items || []).map(i => `<div style="display:flex;justify-content:space-between;font-size:12.5px;padding:2px 0;color:#5e503f">
                <span>${esc(i.emoji || '🍽️')} ${esc(i.name)} ${i.variant?'('+esc(i.variant)+')':''} × ${i.qty}</span>
                <b>${money(i.price * i.qty)}</b>
              </div>`).join('')}
              <div style="display:flex;justify-content:space-between;margin-top:8px;padding-top:8px;border-top:1px dashed #ddd;font-weight:800">
                <span>Total</span><span style="color:var(--accent)">${money(o.total)}</span>
              </div>
            </div>`;
          }).join('') : '<div style="text-align:center;padding:30px;color:#8c7d6b">No active orders yet.</div>'}
          <div style="display:flex;gap:8px;margin-top:10px">
            <button class="btn btn-primary btn-sm" style="flex:1" onclick="CustomerApp.setView('menu')">🍽️ + Order More</button>
            ${config.show_request_bill_btn ? `<button class="btn btn-ghost btn-sm" style="flex:1;background:#fff;color:#1a1208;border:1px solid #ddd" onclick="CustomerApp.ping('bill','Request Bill')">💳 Request Bill</button>` : ''}
          </div>
        </div>${nav}`;
      return;
    }

    if (cState.view === 'services') {
      screen.innerHTML = `${hero}
        <div class="cust-body">
          <b style="font-size:15px;display:block;margin-bottom:4px;color:#1a1208">Quick Table Services</b>
          <p style="font-size:12px;color:#7a6c5d;margin-bottom:12px">Tap any service to alert your waiter (paid services show their charge)</p>
          <div class="svc-grid">
            <button class="svc-btn" onclick="CustomerApp.ping('waiter','Call Waiter')">🔔 Call Waiter</button>
            ${config.show_request_bill_btn ? `<button class="svc-btn" onclick="CustomerApp.ping('bill','Request Bill')">💳 Request Bill</button>` : ''}
            ${custom_services.map(s => {
              const p = Number(s.price || 0);
              return `<button class="svc-btn" style="flex-direction:column;gap:3px;padding:12px 8px" onclick="CustomerApp.tapService('${s.id}','${esc(s.label)}',${p})">
                <span>${esc(s.emoji || '🛎️')} ${esc(s.label)}</span>
                <small style="font-size:10.5px;color:${p>0?'var(--accent)':'#10b981'};font-weight:800">${p > 0 ? money(p) : 'Free'}</small>
              </button>`;
            }).join('')}
          </div>
        </div>${nav}`;
      return;
    }

    if (cState.view === 'feedback') {
      screen.innerHTML = `${hero}
        <div class="cust-body">
          <div style="background:#fff;border:1px solid #ede5d8;border-radius:18px;padding:20px;text-align:center;color:#1a1208">
            <h4 style="font-size:17px;font-weight:900;margin-bottom:4px">How was your experience?</h4>
            <p style="font-size:12px;color:#7a6c5d;margin-bottom:14px">Your feedback goes straight to the restaurant owner</p>
            <div style="display:flex;justify-content:center;gap:6px;margin-bottom:14px">
              ${[1,2,3,4,5].map(n => `<button class="star-btn ${n<=cState.fbRating?'on':''}" onclick="CustomerApp.setRating(${n})">★</button>`).join('')}
            </div>
            <textarea id="custFbMsg" rows="3" placeholder="Optional message or suggestion..." style="width:100%;padding:10px;border:1px solid #ddd;border-radius:10px;background:#faf7f2;color:#1a1208;margin-bottom:12px"></textarea>
            <button class="btn btn-primary btn-block" onclick="CustomerApp.submitFeedback()">Submit Feedback</button>
          </div>
        </div>${nav}`;
      return;
    }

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
      <div class="cat-scroll">
        ${categories.map(c => `<button class="cat-pill ${c.id===activeCat?.id && cState.filter==='all'?'active':''}" onclick="CustomerApp.selectCat('${c.id}')">${esc(c.emoji || '🍽️')} ${esc(tName(c))}</button>`).join('')}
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
            <div class="mi-emoji">${m.photo_path ? `<img src="${esc(m.photo_path)}" loading="lazy" style="width:100%;height:100%;object-fit:cover;border-radius:12px">` : esc(m.emoji || '🍛')}</div>
            <div style="flex:1;min-width:0;color:#1a1208">
              <div style="font-weight:800;font-size:13.5px;display:flex;align-items:center;gap:5px">
                <span class="veg-dot ${esc(m.dietary)}"></span>
                <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(tName(m))}</span>
                ${m.is_spicy?'<span>🌶️</span>':''}
                ${m.is_special?'<span style="font-size:10px;background:#fef3c7;color:#b45309;padding:1px 5px;border-radius:5px">★</span>':''}
              </div>
              <div style="font-size:11px;color:#7a6c5d;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(tDesc(m))}</div>
              <div style="display:flex;align-items:center;gap:7px;margin-top:3px;flex-wrap:wrap">
                <b style="color:var(--accent);font-size:13.5px">${money(m.price)}</b>
                ${m.stock_count !== null && m.stock_count <= 5 ? `<span style="font-size:10px;background:#fee2e2;color:#b91c1c;padding:1px 6px;border-radius:5px;font-weight:700">Only ${m.stock_count} left</span>` : ''}
                ${m.model_3d_path ? `<button onclick="event.stopPropagation();CustomerApp.view3D('${esc(m.model_3d_path)}','${esc(tName(m))}')" style="font-size:10.5px;background:#eef2ff;color:#4338ca;padding:2px 7px;border-radius:6px;font-weight:800">🧊 View 3D</button>` : ''}
              </div>
            </div>
            <div class="mi-add">${qtyInCart || '+'}</div>
          </div>`;
        }).join('') || '<div style="text-align:center;padding:30px;color:#8c7d6b">No dishes match this filter.</div>'}
      </div>
      ${cartCount ? `<div class="cart-bar"><button class="cb-btn" onclick="CustomerApp.openCart()"><span>🛒 View Cart (${cartCount})</span><span>${money(cartSub)}</span></button></div>` : ''}
      <div class="cart-drawer" id="custCartDrawer" onclick="if(event.target===this)CustomerApp.closeCart()">
        <div class="cart-panel" style="color:#1a1208">
          <div style="padding:16px 20px 10px;border-bottom:1px solid #ede5d8;display:flex;justify-content:space-between;align-items:center">
            <h4 style="font-size:16px;font-weight:800;color:#1a1208">🛒 Table ${esc(tableDisplay)} Cart</h4>
            <button onclick="CustomerApp.closeCart()" style="font-size:20px;color:#1a1208;padding:4px 8px">✕</button>
          </div>
          <div style="padding:10px 20px;overflow-y:auto;flex:1" id="custCartBody"></div>
          <div style="padding:14px 20px 18px;border-top:1px solid #ede5d8" id="custCartFoot"></div>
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
    const upsells = [...upsellIds]
      .filter(uid => !cState.cart.some(l => l.id === uid))
      .map(uid => cState.data.menu_items.find(x => x.id === uid))
      .filter(Boolean).slice(0, 3);

    document.getElementById('custCartBody').innerHTML = `
      ${cState.cart.map((l, idx) => `
        <div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid #f2ebe1;color:#1a1208">
          <div style="width:42px;height:42px;border-radius:10px;background:#fff4e6;display:grid;place-items:center;font-size:22px;overflow:hidden;flex:none">
            ${l.photo_path ? `<img src="${esc(l.photo_path)}" style="width:100%;height:100%;object-fit:cover">` : esc(l.emoji || '🍛')}
          </div>
          <div style="flex:1;min-width:0">
            <b style="font-size:13.5px;display:block;color:#1a1208">${esc(l.name)} ${l.variant?'('+esc(l.variant)+')':''}</b>
            ${l.addons?.length?`<div style="font-size:11px;color:#7a6c5d">+ ${l.addons.map(esc).join(', ')}</div>`:''}
            <small style="color:var(--accent);font-weight:700">${money(l.price)}</small>
          </div>
          <button onclick="CustomerApp.qty(${idx},-1)" style="width:30px;height:30px;border-radius:8px;background:#f4ede3;color:#1a1208;font-weight:900;font-size:16px">−</button>
          <b style="min-width:20px;text-align:center;color:#1a1208">${l.qty}</b>
          <button onclick="CustomerApp.qty(${idx},1)" style="width:30px;height:30px;border-radius:8px;background:#f4ede3;color:#1a1208;font-weight:900;font-size:16px">+</button>
        </div>
      `).join('')}
      ${upsells.length ? `<div style="margin-top:12px;background:#fff8ed;border:1px solid #fde68a;border-radius:12px;padding:10px;color:#1a1208">
        <div style="font-size:11px;font-weight:800;color:#b45309;margin-bottom:6px">✨ PAIRS WELL WITH</div>
        ${upsells.map(u => `<div style="display:flex;align-items:center;justify-content:space-between;padding:5px 0;font-size:12.5px">
          <span style="display:flex;align-items:center;gap:6px">${u.photo_path?`<img src="${esc(u.photo_path)}" style="width:24px;height:24px;border-radius:6px;object-fit:cover">`:esc(u.emoji || '🍽️')} <span>${esc(tName(u))} · <b>${money(u.price)}</b></span></span>
          <button class="btn btn-primary btn-xs" onclick="CustomerApp.quickAdd('${u.id}')">+ Add</button>
        </div>`).join('')}
      </div>` : ''}
    `;

    document.getElementById('custCartFoot').innerHTML = `
      <div style="display:flex;justify-content:space-between;font-weight:900;font-size:16px;margin-bottom:10px;color:#1a1208"><span>Total</span><span style="color:var(--accent)">${money(sub)}</span></div>
      <input id="custNotes" value="${esc(cState.pendingNotes)}" oninput="CustomerApp.setNotes(this.value)" placeholder="Cooking notes (optional)..." style="width:100%;padding:10px;border:1px solid #d6cdc0;border-radius:10px;margin-bottom:10px;background:#faf7f2;color:#1a1208">
      <button class="btn btn-primary btn-block" onclick="CustomerApp.openConfirmOrder()">Review & Confirm Order →</button>
    `;
  }

  function getGPS() {
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve({});
      navigator.geolocation.getCurrentPosition(p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }), () => resolve({}), { enableHighAccuracy: true, timeout: 7000 });
    });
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
    open(table) {
      cState.tableName = table || '';
      cState.view = 'menu';
      load(false);
      clearInterval(cState.pollTimer);
      cState.pollTimer = setInterval(() => {
        if (document.visibilityState === 'visible') load(true);
      }, 8000);
    },
    stop() { clearInterval(cState.pollTimer); },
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
            ${m.photo_path ? `<img src="${esc(m.photo_path)}" style="width:100%;height:100%;object-fit:cover">` : esc(m.emoji || '🍛')}
          </div>
          <div><b style="font-size:14px">${esc(tName(m))}</b><div class="cell-sub">${esc(tDesc(m))}</div></div>
        </div>
        ${m.variants?.length ? `<div class="field"><label>Choose Variant</label>
          ${m.variants.map((v, i) => `<label style="display:flex;align-items:center;gap:8px;padding:9px 10px;background:var(--surface-2);border:1px solid var(--border);border-radius:9px;margin-bottom:6px;cursor:pointer">
            <input type="radio" name="cvVar" value="${esc(v.name)}" data-delta="${v.price_delta||0}" ${i===0?'checked':''}>
            <span style="flex:1;font-weight:600">${esc(v.name)}</span><b style="color:var(--accent)">${v.price_delta>0?'+'+money(v.price_delta):'Included'}</b>
          </label>`).join('')}</div>` : ''}
        ${m.addons?.length ? `<div class="field"><label>Optional Paid Add-ons</label>
          ${m.addons.map(a => `<label style="display:flex;align-items:center;gap:8px;padding:9px 10px;background:var(--surface-2);border:1px solid var(--border);border-radius:9px;margin-bottom:6px;cursor:pointer">
            <input type="checkbox" class="cvAdd" value="${esc(a.name)}" data-price="${a.price||0}">
            <span style="flex:1;font-weight:600">${esc(a.name)}</span><b style="color:var(--accent)">+${money(a.price)}</b>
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
      const wasCartOpen = document.getElementById('custCartDrawer')?.classList.contains('open');
      if (wasCartOpen) renderCart();
      else render();
    },
    openCart() { document.getElementById('custCartDrawer')?.classList.add('open'); renderCart(); },
    closeCart() { document.getElementById('custCartDrawer')?.classList.remove('open'); render(); },
    qty(idx, d) {
      cState.cart[idx].qty += d;
      if (cState.cart[idx].qty <= 0) cState.cart.splice(idx, 1);
      if (!cState.cart.length) { this.closeCart(); } else { renderCart(); }
    },
    openConfirmOrder() {
      const notesEl = document.getElementById('custNotes');
      if (notesEl) cState.pendingNotes = notesEl.value;
      const sub = cState.cart.reduce((s, l) => s + l.price * l.qty, 0);
      const t = cState.data?.table;
      const tLabel = t ? (t.display_name ? `${t.name} (${t.display_name})` : t.name) : cState.tableName;
      window.openModalPublic(
        'Confirm Your Order',
        `Table ${tLabel} · Sending directly to Kitchen`,
        `
          <div style="background:var(--surface-2);border-radius:12px;padding:12px;margin-bottom:12px">
            ${cState.cart.map(l => `<div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;font-size:13px">
              <span><b>${l.qty}×</b> ${esc(l.emoji || '🍛')} ${esc(l.name)} ${l.variant?'('+esc(l.variant)+')':''}</span>
              <b>${money(l.price * l.qty)}</b>
            </div>`).join('')}
            <div style="display:flex;justify-content:space-between;margin-top:8px;padding-top:8px;border-top:1px solid var(--border);font-weight:900;font-size:15px">
              <span>Total</span><span style="color:var(--accent)">${money(sub)}</span>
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
      if (btn) { btn.disabled = true; btn.textContent = 'Verifying location & sending...'; }
      try {
        const gps = cState.data.config.geo_enabled ? await getGPS() : {};
        await API.placeOrder({
          table_name: cState.tableName,
          items: cState.cart.map(i => ({ id: i.id, qty: i.qty, variant: i.variant, addons: i.addons })),
          notes: cState.pendingNotes,
          lat: gps.lat, lng: gps.lng
        });
        cState.cart = [];
        cState.pendingNotes = '';
        closeModal();
        document.getElementById('custCartDrawer')?.classList.remove('open');
        cState.view = 'orders';
        window.showToast('✅ Order sent to kitchen!');
        await load(true);
        render();
      } catch (e) {
        if (e.payload && e.payload.code === 'GEO_BLOCKED') {
          closeModal();
          showGeoBlockedPopup(e.payload);
          return;
        }
        if (errEl) { errEl.textContent = '⚠️ ' + e.message; errEl.style.display = 'block'; }
        window.showToast(e.message);
        if (btn) { btn.disabled = false; btn.textContent = '✅ Confirm & Send Order'; }
      }
    },
    tapService(id, label, price) {
      if (price > 0) {
        window.openModalPublic('Confirm Paid Service', `${label} · Charge: ${money(price)}`,
          `<p style="font-size:13.5px">This additional service has a charge of <b>${money(price)}</b>. Send request to your waiter?</p>`,
          `<button class="btn btn-ghost" onclick="closeModal()">Cancel</button><button class="btn btn-primary" onclick="closeModal();CustomerApp.ping('custom','${esc(label)}','${id}')">Confirm (${money(price)})</button>`
        );
      } else {
        this.ping('custom', label, id);
      }
    },
    async ping(type, label, serviceId = null) {
      try {
        await API.sendPing({ table_name: cState.tableName, ping_type: type, label, service_id: serviceId });
        window.showToast(`✅ ${label} sent!`);
      } catch (e) { window.showToast(e.message); }
    },
    async submitFeedback() {
      try {
        await API.sendFeedback({ table_name: cState.tableName, rating: cState.fbRating, message: document.getElementById('custFbMsg')?.value || '' });
        window.showToast('⭐ Thank you for your feedback!');
        cState.view = 'menu'; render();
      } catch (e) { window.showToast(e.message); }
    }
  };
})();
