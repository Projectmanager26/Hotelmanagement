(function() {
  const $ = (s, r = document) => r.querySelector(s);
  const state = { data: null, shopId: null, view: 'dashboard', menuCatId: null, knownOrderIds: new Set(), knownReadyIds: new Set(), knownPingIds: new Set(), pollTimer: null };

  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
  }
  function toast(msg) {
    const el = document.createElement('div');
    el.className = 'toast'; el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = '.25s'; }, 2800);
    setTimeout(() => el.remove(), 3100);
  }
  window.showToast = toast;

  function openModal(title, sub, body, foot) {
    $('#modalTitle').textContent = title; $('#modalSub').textContent = sub || '';
    $('#modalBody').innerHTML = body; $('#modalFoot').innerHTML = foot;
    $('#modal').classList.add('open');
  }
  window.closeModal = () => $('#modal').classList.remove('open');

  function getShop() { return state.data?.shops?.find(s => s.id === state.shopId) || state.data?.shops?.[0]; }
  function money(n, shop = getShop()) { return (shop?.currency || '₹') + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 }); }
  function getRoleConfig(shop) { return Object.assign({ chef_enabled: true, waiter_enabled: true, receptionist_enabled: true }, shop?.role_config || {}); }

  function getViews(role, shop) {
    const rc = getRoleConfig(shop);
    if (role === 'superadmin') return [
      { id: 'tenants', label: 'Shops, Quotas & CSV', icon: 'store' },
      { id: 'dashboard', label: 'Shop Overview', icon: 'dashboard' },
      { id: 'kitchen', label: 'Kitchen KDS', icon: 'flame' },
      { id: 'delivery', label: 'Waiter Pickup', icon: 'bell' },
      { id: 'billing', label: 'Floor & Billing', icon: 'bill' },
      { id: 'menu', label: 'Menu Editor', icon: 'book' },
      { id: 'tables', label: 'Tables, Geo & QR', icon: 'grid' },
      { id: 'roles', label: 'Roles & Staff', icon: 'users' },
      { id: 'branding', label: 'Branding & CSV', icon: 'settings' }
    ];
    if (role === 'admin') return [
      { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
      { id: 'kitchen', label: 'Kitchen KDS', icon: 'flame', merged: !rc.chef_enabled && !rc.receptionist_enabled ? 'Chef' : null },
      ...(!rc.waiter_enabled && !rc.receptionist_enabled ? [{ id: 'delivery', label: 'Ready to Deliver', icon: 'bell', merged: 'Waiter' }] : []),
      { id: 'billing', label: 'Floor & Billing', icon: 'bill', merged: !rc.receptionist_enabled ? 'Desk' : null },
      { id: 'menu', label: 'Menu Editor', icon: 'book' },
      { id: 'tables', label: 'Tables, Geo & QR', icon: 'grid' },
      { id: 'roles', label: 'Roles & Staff', icon: 'users' },
      { id: 'branding', label: 'Branding & CSV', icon: 'settings' }
    ];
    if (role === 'receptionist') return [
      { id: 'billing', label: 'Floor & Billing', icon: 'bill' },
      ...(!rc.chef_enabled ? [{ id: 'kitchen', label: 'Kitchen KDS', icon: 'flame', merged: 'Chef' }] : []),
      ...(!rc.waiter_enabled ? [{ id: 'delivery', label: 'Ready to Deliver', icon: 'bell', merged: 'Waiter' }] : []),
      { id: 'tables', label: 'Tables & QR', icon: 'grid' }
    ];
    if (role === 'chef') return [
      { id: 'kitchen', label: 'Kitchen KDS', icon: 'flame' },
      { id: 'menu', label: 'Menu & 86 Stock', icon: 'book' }
    ];
    return [
      { id: 'delivery', label: 'Ready to Deliver', icon: 'bell' },
      { id: 'tables', label: 'Tables & QR', icon: 'grid' }
    ];
  }

  async function syncConsole(firstLoad = false) {
    try {
      const data = await API.getConsole(state.shopId);
      state.data = data;
      state.shopId = data.active_shop_id;
      const role = data.user.role;
      const rc = getRoleConfig(getShop());
      const handlesChef = role === 'chef' || (!rc.chef_enabled && role === 'receptionist') || (!rc.chef_enabled && !rc.receptionist_enabled && role === 'admin');
      const handlesWaiter = role === 'waiter' || (!rc.waiter_enabled && role === 'receptionist') || (!rc.waiter_enabled && !rc.receptionist_enabled && role === 'admin');

      if (!firstLoad) {
        data.orders.forEach(o => {
          if (o.status === 'new' && !state.knownOrderIds.has(o.id) && handlesChef) {
            VoiceEngine.announceNewOrder(o.table_name, o.items || []); toast(`🔥 New order for Table ${o.table_name}`);
          }
          if (o.status === 'ready' && !state.knownReadyIds.has(o.id) && handlesWaiter) {
            VoiceEngine.announceOrderReady(o.table_name, o.order_code); toast(`🛎️ Ready for Table ${o.table_name}`);
          }
        });
        data.service_pings.forEach(p => {
          if (!state.knownPingIds.has(p.id) && (handlesWaiter || role === 'receptionist' || role === 'admin')) {
            VoiceEngine.announcePing(p.table_name, p.ping_type); toast(`🔔 Table ${p.table_name}: ${p.ping_type.toUpperCase()}`);
          }
        });
      }
      state.knownOrderIds = new Set(data.orders.map(o => o.id));
      state.knownReadyIds = new Set(data.orders.filter(o => o.status === 'ready').map(o => o.id));
      state.knownPingIds = new Set(data.service_pings.map(p => p.id));
      render();
    } catch (e) {
      if (e.message.includes('Unauthorized')) showLogin();
    }
  }

  function showLogin() {
    clearInterval(state.pollTimer);
    $('#loginScreen').classList.add('open');
    $('#consoleApp').style.display = 'none';
  }

  function render() {
    const d = state.data; if (!d) return;
    const shop = getShop(); const user = d.user;
    if (shop) {
      document.documentElement.style.setProperty('--accent', shop.accent_color || '#ff6b35');
      $('#brandMark').innerHTML = shop.logo_url ? `<img src="${esc(shop.logo_url)}">` : esc(shop.logo_emoji || '🍽️');
      $('#brandName').textContent = user.role === 'superadmin' ? 'Restaurant OS' : shop.name;
      $('#brandTag').textContent = user.role === 'superadmin' ? 'Super Admin SaaS' : (shop.tagline || shop.shop_type);
    }
    $('#roleName').textContent = user.name;
    $('#roleUser').textContent = user.login_id || user.role.toUpperCase();
    $('#roleIco').textContent = user.role.slice(0, 2).toUpperCase();

    const oSel = $('#outletSelect');
    if (user.role === 'superadmin') {
      oSel.style.display = 'block';
      oSel.innerHTML = d.shops.map(s => `<option value="${s.id}" ${s.id===state.shopId?'selected':''}>${esc(s.logo_emoji)} ${esc(s.name)}</option>`).join('');
    } else oSel.style.display = 'none';

    const muted = VoiceEngine.isMuted();
    $('#voiceMuteBtn').className = muted ? 'v-off' : 'v-on';
    $('#voiceMuteBtn').innerHTML = muted ? '🔇 Muted' : '🔊 Voice On';

    const views = getViews(user.role, shop);
    if (!views.find(v => v.id === state.view)) state.view = views[0].id;

    $('#nav').innerHTML = views.map(v => `
      <button class="nav-item ${v.id===state.view?'active':''}" onclick="App.nav('${v.id}')">
        <svg class="i"><use href="#i-${v.icon}"/></svg><span>${v.label}</span>
        ${v.merged ? `<span class="merged-tag">+${v.merged}</span>` : ''}
      </button>
    `).join('');

    $('#pageTitle').textContent = views.find(v => v.id === state.view)?.label || 'Dashboard';
    $('#rolePill').textContent = user.role.toUpperCase();
    $('#pageSub').textContent = shop ? `${shop.logo_emoji} ${shop.name}` : '';
    $('#content').innerHTML = (RENDERERS[state.view] || RENDERERS.dashboard)(shop);
  }

  const RENDERERS = {
    tenants() {
      const d = state.data;
      const csvTables = ['shops', 'staff_users', 'orders', 'menu_items', 'dining_tables', 'audit_logs'];
      return `
        <div class="card mb" style="border-color:var(--green)">
          <div class="card-head">
            <div><h3>📊 Export Everything to CSV (Super Admin)</h3><div class="sub">One-click Excel-ready CSV downloads for all platform tables (password hashes excluded)</div></div>
          </div>
          <div class="card-body" style="display:flex;gap:8px;flex-wrap:wrap">
            ${csvTables.map(t => `<a class="btn btn-ghost btn-sm" href="${API.exportCsvUrl(t)}" download>⬇️ ${t}.csv</a>`).join('')}
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <div><h3>Client Restaurants & Resource Limits (${d.shops.length})</h3><div class="sub">Create restaurants with Owner Email/Password and control their Staff, Table & Menu limits</div></div>
            <div class="spacer"></div>
            <button class="btn btn-primary btn-sm" onclick="App.addShopModal()">+ Create Restaurant</button>
          </div>
          <div class="card-body">
            <div class="grid g-2">
              ${d.shops.map(s => `<div class="card" style="background:var(--surface-2)"><div class="card-body">
                <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px">
                  <div style="width:42px;height:42px;border-radius:10px;background:${esc(s.accent_color)};display:grid;place-items:center;font-size:22px">${esc(s.logo_emoji)}</div>
                  <div style="flex:1"><b>${esc(s.name)}</b><div class="cell-sub">${esc(s.slug)} · ${esc(s.shop_type)}</div></div>
                  <span class="badge ${s.active?'b-green':'b-red'}">${s.active?'Active':'Paused'}</span>
                </div>
                <div class="cell-sub" style="margin-bottom:12px">
                  Limits: <b>${s.max_staff}</b> Staff · <b>${s.max_tables}</b> Tables · <b>${s.max_menu_items}</b> Dishes
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  <button class="btn btn-primary btn-xs" onclick="App.selectShop('${s.id}','dashboard')">Manage</button>
                  <button class="btn btn-ghost btn-xs" onclick="App.editLimitsModal('${s.id}')">⚙️ Set Limits</button>
                  <a class="btn btn-ghost btn-xs" href="${API.exportCsvUrl('orders', s.id)}" download>⬇️ Orders CSV</a>
                </div>
              </div></div>`).join('')}
            </div>
          </div>
        </div>
      `;
    },
    dashboard(shop) {
      const d = state.data;
      const active = d.orders.filter(o => !['paid','cancelled'].includes(o.status));
      const paid = d.orders.filter(o => o.status === 'paid');
      return `
        ${renderPings(d.service_pings)}
        <div class="grid g-kpi mb">
          <div class="stat"><div class="stat-label"><span class="dot"></span>Paid Revenue</div><div class="stat-val">${money(paid.reduce((a,b)=>a+Number(b.total),0), shop)}</div></div>
          <div class="stat"><div class="stat-label"><span class="dot"></span>Live Orders</div><div class="stat-val">${active.length}</div></div>
          <div class="stat"><div class="stat-label"><span class="dot"></span>Menu Quota</div><div class="stat-val">${d.menu_items.length} / ${shop.max_menu_items}</div></div>
          <div class="stat"><div class="stat-label"><span class="dot"></span>Staff Quota</div><div class="stat-val">${d.staff_users.length} / ${shop.max_staff}</div></div>
        </div>
        <div class="card">
          <div class="card-head"><h3>Live Orders</h3><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.openPOS()">+ New POS Order</button></div>
          <div class="card-body">
            ${active.length ? `<div class="grid g-3">${active.map(o => `<div class="ticket t-${esc(o.status)}">
              <div class="tk-top"><span class="tk-table">Table ${esc(o.table_name)}</span><span class="badge b-amber">${esc(o.status.toUpperCase())}</span></div>
              <ul>${(o.items||[]).map(i=>`<li><b>${i.qty}×</b> ${esc(i.emoji)} ${esc(i.name)}</li>`).join('')}</ul>
            </div>`).join('')}</div>` : '<div class="note">No live orders.</div>'}
          </div>
        </div>
      `;
    },
    kitchen() {
      const d = state.data;
      const newO = d.orders.filter(o => o.status === 'new');
      const prepO = d.orders.filter(o => o.status === 'prep');
      const readyO = d.orders.filter(o => o.status === 'ready');
      return `<div class="kds">
        <div class="kds-col"><h4>1. New (${newO.length})</h4>${newO.map(o => `<div class="ticket t-new">
          <div class="tk-top"><span class="tk-table">Table ${esc(o.table_name)}</span><span class="tk-time">${esc(o.order_code)}</span></div>
          <ul>${(o.items||[]).map(i=>`<li><b>${i.qty}×</b> ${esc(i.emoji)} ${esc(i.name)}</li>`).join('')}</ul>
          <div class="tk-actions"><button class="btn btn-primary btn-sm btn-block" onclick="App.status('${o.id}','prep')">🔥 Accept & Cook</button></div>
        </div>`).join('')}</div>
        <div class="kds-col"><h4>2. Preparing (${prepO.length})</h4>${prepO.map(o => `<div class="ticket t-prep">
          <div class="tk-top"><span class="tk-table">Table ${esc(o.table_name)}</span><span class="tk-time">${esc(o.order_code)}</span></div>
          <ul>${(o.items||[]).map(i=>`<li><b>${i.qty}×</b> ${esc(i.emoji)} ${esc(i.name)}</li>`).join('')}</ul>
          <div class="tk-actions"><button class="btn btn-success btn-sm btn-block" onclick="App.status('${o.id}','ready')">✅ Mark Completed</button></div>
        </div>`).join('')}</div>
        <div class="kds-col"><h4>3. Ready (${readyO.length})</h4>${readyO.map(o => `<div class="ticket t-ready">
          <div class="tk-top"><span class="tk-table">Table ${esc(o.table_name)}</span><span class="badge b-green">READY</span></div>
          <ul>${(o.items||[]).map(i=>`<li><b>${i.qty}×</b> ${esc(i.emoji)} ${esc(i.name)}</li>`).join('')}</ul>
        </div>`).join('')}</div>
      </div>`;
    },
    delivery() {
      const d = state.data; const ready = d.orders.filter(o => o.status === 'ready');
      return `${renderPings(d.service_pings)}<div class="card">
        <div class="card-head"><h3>🛎️ Ready to Deliver</h3><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.openPOS()">+ Take Order</button></div>
        <div class="card-body">${ready.length ? `<div class="grid g-2">${ready.map(o => `<div class="pickup-card">
          <div style="margin-bottom:10px"><span class="pickup-table-badge">📍 TABLE ${esc(o.table_name)}</span></div>
          <ul style="list-style:none;margin-bottom:12px">${(o.items||[]).map(i=>`<li><b>${i.qty}×</b> ${esc(i.emoji)} ${esc(i.name)}</li>`).join('')}</ul>
          <button class="btn btn-primary btn-block" onclick="App.status('${o.id}','served')">✅ Delivered to Table ${esc(o.table_name)}</button>
        </div>`).join('')}</div>` : '<div class="note">No orders waiting for pickup.</div>'}</div>
      </div>`;
    },
    billing(shop) {
      const d = state.data; const served = d.orders.filter(o => o.status === 'served');
      return `${renderPings(d.service_pings)}<div class="card">
        <div class="card-head"><h3>Open Bills</h3><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.openPOS()">+ POS Order</button></div>
        <div class="card-body">${served.length ? served.map(o => `<div class="setting-row">
          <div class="txt"><b>Table ${esc(o.table_name)} · ${esc(o.order_code)}</b><small>${(o.items||[]).map(i=>`${i.qty}× ${esc(i.name)}`).join(', ')}</small></div>
          <b style="color:var(--accent)">${money(o.total, shop)}</b>
          <button class="btn btn-primary btn-sm" onclick="App.status('${o.id}','paid')">💳 Mark Paid</button>
        </div>`).join('') : '<div class="note">No open bills.</div>'}</div>
      </div>`;
    },
    menu(shop) {
      const d = state.data; const cats = d.categories;
      const activeCat = cats.find(c => c.id === state.menuCatId) || cats[0];
      state.menuCatId = activeCat?.id || null;
      const items = activeCat ? d.menu_items.filter(m => m.category_id === activeCat.id) : [];
      const isAdmin = ['superadmin','admin'].includes(d.user.role);
      return `<div class="card">
        <div class="card-head"><div><h3>Menu Editor</h3><div class="sub">${d.menu_items.length} / ${shop.max_menu_items} dishes used</div></div><div class="spacer"></div>${isAdmin?`<button class="btn btn-primary btn-sm" onclick="App.addItemModal()">+ Add Dish</button>`:''}</div>
        <div class="card-body"><div class="menu-grid-editor">
          <div>
            ${cats.map(c => `<div class="cat-item ${c.id===activeCat?.id?'active':''}" onclick="App.selectCat('${c.id}')">${esc(c.emoji)} ${esc(c.name)}</div>`).join('')}
            ${isAdmin?`<button class="btn btn-ghost btn-sm btn-block" style="margin-top:8px" onclick="App.addCatModal()">+ New Category</button>`:''}
          </div>
          <div class="items-grid">
            ${items.map(m => `<div class="item-card ${m.available?'':'off'}">
              <b>${esc(m.emoji)} ${esc(m.name)}</b>
              <div style="color:var(--accent);font-weight:800;margin:4px 0">${money(m.price, shop)}</div>
              <div style="display:flex;gap:6px;margin-top:8px">
                <button class="btn btn-xs ${m.available?'btn-ghost':'btn-danger'}" onclick="App.toggle86('${m.id}')">${m.available?'86 Stock':'Out'}</button>
                ${isAdmin?`<button class="btn btn-danger btn-xs" onclick="App.deleteItem('${m.id}')">Delete</button>`:''}
              </div>
            </div>`).join('')}
          </div>
        </div></div>
      </div>`;
    },
    tables(shop) {
      const d = state.data; const isAdmin = ['superadmin','admin'].includes(d.user.role);
      return `
        ${isAdmin ? `<div class="card mb"><div class="card-head"><h3>📍 Server-Verified Geofencing</h3></div><div class="card-body">
          <div class="form-row"><div class="field"><label>Latitude</label><input id="gLat" type="number" step="0.000001" value="${shop.geo_lat}"></div><div class="field"><label>Longitude</label><input id="gLng" type="number" step="0.000001" value="${shop.geo_lng}"></div></div>
          <div class="form-row"><div class="field"><label>Radius (m)</label><input id="gRad" type="number" value="${shop.geo_radius_m}"></div><div class="setting-row" style="border:none"><div class="txt"><b>Enforce GPS</b></div><label class="switch"><input type="checkbox" id="gEn" ${shop.geo_enabled?'checked':''}><span class="slider"></span></label></div></div>
          <button class="btn btn-primary btn-sm" onclick="App.saveGeo()">Save Geofence</button>
        </div></div>` : ''}
        <div class="card"><div class="card-head"><div><h3>Tables & Printable QRs</h3><div class="sub">${d.dining_tables.length} / ${shop.max_tables} tables used</div></div><div class="spacer"></div><button class="btn btn-ghost btn-sm" onclick="App.printQRs()">🖨️ Print All</button>${isAdmin?`<button class="btn btn-primary btn-sm" onclick="App.addTableModal()">+ Add Table</button>`:''}</div>
        <div class="card-body"><div class="tables-grid">
          ${d.dining_tables.map(t => `<div class="table-card">
            <div class="tc-name">${esc(t.name)}</div>
            <div class="cell-sub">${t.seats} seats · ${esc(t.zone)}</div>
            <div class="qr-box"><img src="${App.qrUrl(shop, t)}" alt="QR"></div>
            <div style="display:flex;gap:6px;justify-content:center">
              <button class="btn btn-ghost btn-xs" onclick="App.openCustomer('${esc(shop.slug)}','${esc(t.name)}')">📱 Open QR</button>
              ${isAdmin?`<button class="btn btn-danger btn-xs" onclick="App.deleteTable('${t.id}')">Delete</button>`:''}
            </div>
          </div>`).join('')}
        </div></div></div>`;
    },
    roles(shop) {
      const d = state.data; const rc = getRoleConfig(shop);
      return `
        <div class="card mb"><div class="card-head"><h3>Hierarchical Role Failover</h3></div><div class="card-body">
          <div class="setting-row"><div class="txt"><b>Chef Role</b></div><label class="switch"><input type="checkbox" ${rc.chef_enabled?'checked':''} onchange="App.toggleRole('chef_enabled',this.checked)"><span class="slider"></span></label></div>
          <div class="setting-row"><div class="txt"><b>Waiter Role</b></div><label class="switch"><input type="checkbox" ${rc.waiter_enabled?'checked':''} onchange="App.toggleRole('waiter_enabled',this.checked)"><span class="slider"></span></label></div>
          <div class="setting-row"><div class="txt"><b>Receptionist Role</b></div><label class="switch"><input type="checkbox" ${rc.receptionist_enabled?'checked':''} onchange="App.toggleRole('receptionist_enabled',this.checked)"><span class="slider"></span></label></div>
        </div></div>
        <div class="card"><div class="card-head"><div><h3>Staff Accounts (${d.staff_users.length} / ${shop.max_staff} limit)</h3><div class="sub">Email/ID + Hashed Password authentication</div></div><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.addStaffModal()">+ Add Staff</button></div>
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Login ID / Email</th><th>Role</th><th>Action</th></tr></thead><tbody>
          ${d.staff_users.map(u => `<tr><td><b>${esc(u.name)}</b></td><td><code>${esc(u.login_id)}</code></td><td><span class="badge b-blue">${esc(u.role.toUpperCase())}</span></td><td><button class="btn btn-danger btn-xs" onclick="App.deleteStaff('${u.id}')">Remove</button></td></tr>`).join('')}
        </tbody></table></div></div>`;
    },
    branding(shop) {
      return `
        <div class="card mb"><div class="card-head"><h3>📊 Export Shop Data to CSV</h3></div><div class="card-body" style="display:flex;gap:8px;flex-wrap:wrap">
          <a class="btn btn-ghost btn-sm" href="${API.exportCsvUrl('orders', shop.id)}" download>⬇️ Orders CSV</a>
          <a class="btn btn-ghost btn-sm" href="${API.exportCsvUrl('menu_items', shop.id)}" download>⬇️ Menu CSV</a>
          <a class="btn btn-ghost btn-sm" href="${API.exportCsvUrl('staff_users', shop.id)}" download>⬇️ Staff CSV</a>
          <a class="btn btn-ghost btn-sm" href="${API.exportCsvUrl('dining_tables', shop.id)}" download>⬇️ Tables CSV</a>
        </div></div>
        <div class="card"><div class="card-head"><h3>White-Label Branding</h3></div><div class="card-body" style="max-width:560px">
          <div class="form-row"><div class="field"><label>Name</label><input id="bName" value="${esc(shop.name)}"></div><div class="field"><label>Type</label><input id="bType" value="${esc(shop.shop_type)}"></div></div>
          <div class="field"><label>Tagline</label><input id="bTag" value="${esc(shop.tagline)}"></div>
          <div class="form-row"><div class="field"><label>Logo Emoji</label><input id="bEmoji" value="${esc(shop.logo_emoji)}"></div><div class="field"><label>Accent Color</label><input id="bColor" type="color" value="${esc(shop.accent_color)}" style="height:40px"></div></div>
          <div class="field"><label>Logo URL</label><input id="bUrl" value="${esc(shop.logo_url)}"></div>
          <div class="form-row"><div class="field"><label>Currency</label><input id="bCur" value="${esc(shop.currency)}"></div><div class="field"><label>Tax %</label><input id="bTax" type="number" value="${shop.tax_rate}"></div></div>
          <button class="btn btn-primary" onclick="App.saveBranding()">Save Branding</button>
        </div></div>`;
    }
  };

  function renderPings(pings) {
    if (!pings?.length) return '';
    return `<div class="card mb" style="border-color:var(--amber)"><div class="card-body" style="padding:12px 16px">
      ${pings.map(p => `<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0">
        <span>${p.ping_type==='bill'?'💳 Bill Requested':'🔔 Call Waiter'} — <b>Table ${esc(p.table_name)}</b></span>
        <button class="btn btn-ghost btn-xs" onclick="App.resolvePing('${p.id}')">Done ✓</button>
      </div>`).join('')}
    </div></div>`;
  }

  async function safeAction(fn) { try { await fn(); } catch (e) { toast(e.message); } }

  window.App = {
    async login() {
      const btn = $('#loginBtn'); btn.disabled = true; btn.textContent = 'Signing in...';
      try {
        await API.login($('#loginIdInput').value.trim(), $('#loginPassInput').value);
        $('#loginScreen').classList.remove('open'); $('#consoleApp').style.display = 'flex';
        $('#loginPassInput').value = '';
        await syncConsole(true);
        clearInterval(state.pollTimer);
        state.pollTimer = setInterval(() => syncConsole(false), 4000);
      } catch (e) { toast(e.message); } finally { btn.disabled = false; btn.textContent = 'Sign In Securely'; }
    },
    async logout() { await API.logout(); showLogin(); },
    nav(v) { state.view = v; $('#sidebar').classList.remove('open'); render(); },
    selectShop(id, view) { state.shopId = id; if (view) state.view = view; syncConsole(true); },
    status(id, status) { safeAction(async () => { await API.consoleAction('setOrderStatus', { id, status, shop_id: state.shopId }); syncConsole(true); }); },
    resolvePing(id) { safeAction(async () => { await API.consoleAction('resolvePing', { id, shop_id: state.shopId }); syncConsole(true); }); },
    selectCat(id) { state.menuCatId = id; render(); },
    toggle86(id) { safeAction(async () => { await API.consoleAction('toggle86', { id, shop_id: state.shopId }); syncConsole(true); }); },
    deleteItem(id) { safeAction(async () => { await API.consoleAction('deleteItem', { id, shop_id: state.shopId }); syncConsole(true); }); },
    deleteTable(id) { safeAction(async () => { await API.consoleAction('deleteTable', { id, shop_id: state.shopId }); syncConsole(true); }); },
    toggleRole(key, val) { safeAction(async () => { await API.consoleAction('toggleRole', { key, val, shop_id: state.shopId }); syncConsole(true); }); },
    deleteStaff(id) { safeAction(async () => { await API.consoleAction('deleteStaff', { id, shop_id: state.shopId }); syncConsole(true); }); },
    saveGeo() { safeAction(async () => { await API.consoleAction('saveGeo', { shop_id: state.shopId, geo_lat: $('#gLat').value, geo_lng: $('#gLng').value, geo_radius_m: $('#gRad').value, geo_enabled: $('#gEn').checked }); toast('Geofence saved'); syncConsole(true); }); },
    saveBranding() { safeAction(async () => { await API.consoleAction('saveBranding', { shop_id: state.shopId, name: $('#bName').value, shop_type: $('#bType').value, tagline: $('#bTag').value, logo_emoji: $('#bEmoji').value, accent_color: $('#bColor').value, logo_url: $('#bUrl').value, currency: $('#bCur').value, tax_rate: $('#bTax').value }); toast('Branding saved'); syncConsole(true); }); },
    addCatModal() { openModal('New Category', '', `<div class="form-row"><div class="field"><label>Name</label><input id="mCN"></div><div class="field"><label>Emoji</label><input id="mCE" value="🍲"></div></div>`, `<button class="btn btn-primary" onclick="App.saveCat()">Create</button>`); },
    saveCat() { safeAction(async () => { await API.consoleAction('saveCategory', { shop_id: state.shopId, name: $('#mCN').value, emoji: $('#mCE').value }); closeModal(); syncConsole(true); }); },
    addItemModal() { openModal('Add Dish', '', `<div class="form-row"><div class="field"><label>Name</label><input id="mIN"></div><div class="field"><label>Price</label><input id="mIP" type="number" value="200"></div></div>`, `<button class="btn btn-primary" onclick="App.saveItem()">Add</button>`); },
    saveItem() { safeAction(async () => { await API.consoleAction('saveItem', { shop_id: state.shopId, category_id: state.menuCatId, name: $('#mIN').value, price: $('#mIP').value }); closeModal(); syncConsole(true); }); },
    addTableModal() { openModal('Add Table', '', `<div class="form-row"><div class="field"><label>Table Name</label><input id="mTN" placeholder="T-05"></div><div class="field"><label>Seats</label><input id="mTS" type="number" value="4"></div></div>`, `<button class="btn btn-primary" onclick="App.saveTable()">Add</button>`); },
    saveTable() { safeAction(async () => { await API.consoleAction('saveTable', { shop_id: state.shopId, name: $('#mTN').value, seats: $('#mTS').value }); closeModal(); syncConsole(true); }); },
    addStaffModal() {
      openModal('Add Staff Account', 'Create Chef, Waiter, or Receptionist login', `
        <div class="form-row"><div class="field"><label>Full Name</label><input id="mSN" placeholder="Chef Rahul"></div><div class="field"><label>Role</label><select id="mSR"><option value="chef">Chef</option><option value="waiter">Waiter</option><option value="receptionist">Receptionist</option><option value="admin">Admin</option></select></div></div>
        <div class="form-row"><div class="field"><label>Login ID / Email</label><input id="mSL" placeholder="chef2@myhotel.com"></div><div class="field"><label>Password (min 6 chars)</label><input id="mSP" type="password" placeholder="StrongPass@123"></div></div>
      `, `<button class="btn btn-primary" onclick="App.saveStaff()">Create Account</button>`);
    },
    saveStaff() { safeAction(async () => { await API.consoleAction('addStaff', { shop_id: state.shopId, name: $('#mSN').value, role: $('#mSR').value, login_id: $('#mSL').value, password: $('#mSP').value }); closeModal(); toast('Staff account created'); syncConsole(true); }); },
    addShopModal() {
      openModal('Create New Restaurant', 'Set Owner Email/Password & Resource Quotas', `
        <div class="form-row"><div class="field"><label>Restaurant Name</label><input id="mSHN" placeholder="Royal Taj"></div><div class="field"><label>URL Slug</label><input id="mSHS" placeholder="royal-taj"></div></div>
        <div class="form-row"><div class="field"><label>Owner Email / Login ID</label><input id="mSHO" placeholder="owner@royaltaj.com"></div><div class="field"><label>Owner Password (min 6)</label><input id="mSHP" type="password" placeholder="Owner@123"></div></div>
        <div class="form-row"><div class="field"><label>Max Staff Limit</label><input id="mLS" type="number" value="10"></div><div class="field"><label>Max Tables Limit</label><input id="mLT" type="number" value="25"></div></div>
        <div class="field"><label>Max Menu Items Limit</label><input id="mLM" type="number" value="150"></div>
      `, `<button class="btn btn-primary" onclick="App.saveShop()">Create Restaurant</button>`);
    },
    saveShop() { safeAction(async () => { await API.consoleAction('createShop', { name: $('#mSHN').value, slug: $('#mSHS').value, owner_login: $('#mSHO').value, owner_password: $('#mSHP').value, max_staff: $('#mLS').value, max_tables: $('#mLT').value, max_menu_items: $('#mLM').value }); closeModal(); toast('Restaurant onboarded!'); syncConsole(true); }); },
    editLimitsModal(shopId) {
      const s = state.data.shops.find(x => x.id === shopId);
      openModal('Set Restaurant Limits', s.name, `
        <div class="form-row"><div class="field"><label>Max Staff</label><input id="eLS" type="number" value="${s.max_staff}"></div><div class="field"><label>Max Tables</label><input id="eLT" type="number" value="${s.max_tables}"></div></div>
        <div class="form-row"><div class="field"><label>Max Menu Items</label><input id="eLM" type="number" value="${s.max_menu_items}"></div><div class="setting-row" style="border:none"><div class="txt"><b>Active</b></div><label class="switch"><input type="checkbox" id="eLA" ${s.active?'checked':''}><span class="slider"></span></label></div></div>
      `, `<button class="btn btn-primary" onclick="App.saveLimits('${s.id}')">Save Limits</button>`);
    },
    saveLimits(shopId) { safeAction(async () => { await API.consoleAction('updateLimits', { shop_id: shopId, max_staff: $('#eLS').value, max_tables: $('#eLT').value, max_menu_items: $('#eLM').value, active: $('#eLA').checked }); closeModal(); toast('Limits updated'); syncConsole(true); }); },
    openPOS() {
      const d = state.data; const items = d.menu_items.filter(m => m.available); let cart = [];
      openModal('New POS Order', '', `<div class="field"><label>Table</label><select id="pTbl">${d.dining_tables.map(t=>`<option value="${t.id}" data-name="${esc(t.name)}">${esc(t.name)}</option>`).join('')}</select></div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">${items.map(m=>`<button class="btn btn-ghost btn-xs" onclick="window._pAdd('${m.id}')">${esc(m.emoji)} ${esc(m.name)}</button>`).join('')}</div>
        <div id="pCart" class="cell-sub">Tap dishes to add</div>`, `<button class="btn btn-primary" onclick="window._pSend()">Send to Kitchen</button>`);
      window._pAdd = (id) => { const ex = cart.find(x=>x.id===id); if(ex) ex.qty++; else cart.push({id, qty:1}); $('#pCart').textContent = `${cart.reduce((s,x)=>s+x.qty,0)} items selected`; };
      window._pSend = () => safeAction(async () => {
        if (!cart.length) return;
        const sel = $('#pTbl');
        await API.consoleAction('createPosOrder', { shop_id: state.shopId, table_id: sel.value, table_name: sel.options[sel.selectedIndex]?.dataset.name || 'Takeaway', items: cart });
        closeModal(); toast('Order sent!'); syncConsole(true);
      });
    },
    qrUrl(shop, t) { return `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=8&data=${encodeURIComponent(`${location.origin}/#customer?shop=${encodeURIComponent(shop.slug)}&table=${encodeURIComponent(t.name)}`)}`; },
    printQRs() { const shop = getShop(); $('#printSheet').innerHTML = `<div class="print-grid">${state.data.dining_tables.map(t => `<div class="qr-tent"><h2>${esc(shop.logo_emoji)} ${esc(shop.name)}</h2><div class="t-num">TABLE ${esc(t.name)}</div><img src="${this.qrUrl(shop,t)}"><div>Scan to Order</div></div>`).join('')}</div>`; setTimeout(() => window.print(), 250); },
    openCustomer(slug, table) { $('#consoleApp').style.display = 'none'; $('#customerApp').classList.add('open'); CustomerApp.open(slug, table); },
    backToConsole() { CustomerApp.stop(); $('#customerApp').classList.remove('open'); $('#consoleApp').style.display = 'flex'; },
    toggleVoice() { VoiceEngine.toggleMute(); render(); },
    testVoice() { VoiceEngine.test(state.data?.user?.role || 'Staff'); },
    toggleTheme() { const h = document.documentElement; h.dataset.theme = h.dataset.theme === 'dark' ? 'light' : 'dark'; }
  };

  async function boot() {
    if (location.hash.startsWith('#customer')) {
      const p = new URLSearchParams(location.hash.split('?')[1] || '');
      $('#loginScreen').classList.remove('open'); $('#consoleApp').style.display = 'none'; $('#customerApp').classList.add('open');
      CustomerApp.open(p.get('shop'), p.get('table')); return;
    }
    const sess = await API.getSession().catch(() => ({ authenticated: false }));
    if (sess.authenticated) {
      $('#loginScreen').classList.remove('open'); $('#consoleApp').style.display = 'flex';
      await syncConsole(true);
      state.pollTimer = setInterval(() => syncConsole(false), 4000);
    } else showLogin();
  }
  boot();
})();
