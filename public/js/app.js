/**
 * Restaurant OS Pro v5.0 — Complete Single-Tenant Command Center
 * Includes: Interactive Floor Plan Matrix (Admin/Mgr/Waiter), Table Opt-In/Opt-Out & Mark Cleaned,
 * Counter/Receptionist Order Mode, Weekly Trends, Reservations, Inventory & Stock, Customers & Loyalty,
 * Pluggable Mail App (Weekly Owner Report), Change Password (Old + 2x New, min 6 chars), Voice Accents,
 * and Form/Color-Picker Freeze Protection.
 */
(function() {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  const state = {
    data: null,
    view: 'dashboard',
    webTab: 'live',
    previewRole: '',
    menuCatId: null,
    dragData: null,
    activePopupOrderId: null,
    knownOrderIds: new Set(),
    knownReadyIds: new Set(),
    knownPingIds: new Set(),
    counterCart: [],
    pollTimer: null
  };

  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
  }
  function toast(msg) {
    const el = document.createElement('div');
    el.className = 'toast'; el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = '.25s'; }, 3000);
    setTimeout(() => el.remove(), 3300);
  }
  window.showToast = toast;

  function openModal(title, sub, body, foot) {
    $('#modalTitle').textContent = title; $('#modalSub').textContent = sub || '';
    $('#modalBody').innerHTML = body; $('#modalFoot').innerHTML = foot;
    $('#modal').classList.add('open');
  }
  window.openModalPublic = openModal;
  window.closeModal = () => $('#modal').classList.remove('open');

  function money(n) { return (state.data?.config?.currency || '₹') + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 }); }
  function effRole() { return state.previewRole || state.data?.user?.role || 'waiter'; }
  function getRC() { return Object.assign({ chef_enabled: true, waiter_enabled: true, manager_enabled: true, chef_can_edit_menu: false }, state.data?.config?.role_config || {}); }

  // CRITICAL FIX: Never re-render DOM while editing a form, color picker, or modal!
  function isEditingForm() {
    if ($('#modal')?.classList.contains('open')) return true;
    if ($('#chefPopup')?.classList.contains('open')) return true;
    const ae = document.activeElement;
    if (ae && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName)) return true;
    if (['branding', 'mail', 'tables', 'counter'].includes(state.view)) return true;
    return false;
  }

  function getViews(role) {
    const rc = getRC();
    if (role === 'superadmin') return [
      { id: 'subscription', label: 'Subscription & CSV', icon: 'shield' },
      { id: 'dashboard', label: 'Analytics & Trends', icon: 'chart' },
      { id: 'matrix', label: 'Floor Plan Matrix', icon: 'grid' },
      { id: 'counter', label: 'Counter Order', icon: 'bag' },
      { id: 'kitchen', label: 'Kitchen KDS', icon: 'flame' },
      { id: 'delivery', label: 'Waiter Pickup', icon: 'bell' },
      { id: 'reservations', label: 'Reservations', icon: 'cal' },
      { id: 'inventory', label: 'Inventory & Stock', icon: 'box' },
      { id: 'customers', label: 'Customers & Loyalty', icon: 'users' },
      { id: 'menu', label: 'Menu & 3D Editor', icon: 'book' },
      { id: 'tables', label: 'Tables, Geo & QR', icon: 'grid' },
      { id: 'offers', label: 'Live Offers', icon: 'tag' },
      { id: 'website', label: 'Public Website CMS', icon: 'globe' },
      { id: 'services', label: 'Custom Services', icon: 'star' },
      { id: 'feedback', label: 'Feedback', icon: 'star' },
      { id: 'staff', label: 'Staff & Roles', icon: 'users' },
      { id: 'mail', label: 'Mail App Reports', icon: 'mail' },
      { id: 'branding', label: 'Branding & Voice', icon: 'settings' }
    ];
    if (role === 'admin') return [
      { id: 'dashboard', label: 'Analytics & Trends', icon: 'chart' },
      { id: 'matrix', label: 'Floor Plan Matrix', icon: 'grid' },
      { id: 'counter', label: 'Counter Order', icon: 'bag' },
      { id: 'kitchen', label: 'Kitchen KDS', icon: 'flame', merged: !rc.chef_enabled && !rc.manager_enabled ? 'Chef' : null },
      { id: 'delivery', label: 'Waiter Pickup', icon: 'bell', merged: !rc.waiter_enabled && !rc.manager_enabled ? 'Waiter' : null },
      { id: 'reservations', label: 'Reservations', icon: 'cal' },
      { id: 'inventory', label: 'Inventory & Stock', icon: 'box' },
      { id: 'customers', label: 'Customers & Loyalty', icon: 'users' },
      { id: 'menu', label: 'Menu & 3D Editor', icon: 'book' },
      { id: 'tables', label: 'Tables, Geo & QR', icon: 'grid' },
      { id: 'offers', label: 'Live Offers', icon: 'tag' },
      { id: 'website', label: 'Public Website CMS', icon: 'globe' },
      { id: 'services', label: 'Custom Services', icon: 'star' },
      { id: 'feedback', label: 'Feedback', icon: 'star' },
      { id: 'staff', label: 'Staff & Roles', icon: 'users' },
      { id: 'mail', label: 'Mail App Reports', icon: 'mail' },
      { id: 'branding', label: 'Branding & Voice', icon: 'settings' }
    ];
    if (role === 'manager') return [
      { id: 'dashboard', label: 'Daily Analytics', icon: 'chart' },
      { id: 'matrix', label: 'Floor Plan Matrix', icon: 'grid' },
      { id: 'counter', label: 'Counter Order', icon: 'bag' },
      ...(!rc.chef_enabled ? [{ id: 'kitchen', label: 'Kitchen KDS', icon: 'flame', merged: 'Chef' }] : []),
      ...(!rc.waiter_enabled ? [{ id: 'delivery', label: 'Waiter Pickup', icon: 'bell', merged: 'Waiter' }] : []),
      { id: 'reservations', label: 'Reservations', icon: 'cal' },
      { id: 'inventory', label: 'Inventory & Stock', icon: 'box' },
      { id: 'customers', label: 'Customers', icon: 'users' },
      { id: 'menu', label: 'Menu Editor', icon: 'book' },
      { id: 'tables', label: 'Tables & QR', icon: 'grid' },
      { id: 'offers', label: 'Live Offers', icon: 'tag' },
      { id: 'website', label: 'Public Website CMS', icon: 'globe' },
      { id: 'services', label: 'Custom Services', icon: 'star' },
      { id: 'feedback', label: 'Feedback', icon: 'star' }
    ];
    if (role === 'chef') return [
      { id: 'kitchen', label: 'Kitchen KDS', icon: 'flame' },
      { id: 'inventory', label: 'Kitchen Stock', icon: 'box' },
      { id: 'menu', label: 'Menu & 86 Stock', icon: 'book' }
    ];
    return [
      { id: 'delivery', label: 'Ready to Deliver', icon: 'bell' },
      { id: 'matrix', label: 'Table Matrix', icon: 'grid' },
      { id: 'counter', label: 'Take Order', icon: 'bag' }
    ];
  }

  const loadedScopes = new Set();
  function startPollTimer() {
    clearInterval(state.pollTimer);
    const sec = Math.max(5, Number(state.data?.config?.dashboard_refresh_sec || 15));
    state.pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') syncConsole(false, 'live');
    }, sec * 1000);
  }

  async function syncConsole(firstLoad = false, scope = null) {
    try {
      const targetScope = scope || (firstLoad ? state.view : 'live');
      const incoming = await API.getConsole(targetScope);
      if (!state.data) {
        state.data = {
          user: incoming.user, config: incoming.config,
          staff_users: [], categories: [], menu_items: [], dining_tables: [],
          open_sessions: [], custom_services: [], offers: [], orders: [],
          service_pings: [], feedback: [], reservations: [], inventory: [], customers: []
        };
      }
      // Merge only the fetched slices so we never wipe cached tabs
      Object.keys(incoming).forEach(k => {
        if (k !== 'scope' && incoming[k] !== undefined && incoming[k] !== null) state.data[k] = incoming[k];
      });
      if (targetScope !== 'live') loadedScopes.add(targetScope);

      const data = state.data;
      if (data.config?.voice_accent) VoiceEngine.setAccent(data.config.voice_accent);
      if (firstLoad) startPollTimer();

      const role = effRole();
      const rc = getRC();
      const handlesChef = role === 'chef' || (!rc.chef_enabled && role === 'manager') || (!rc.chef_enabled && !rc.manager_enabled && role === 'admin');
      const handlesWaiter = role === 'waiter' || (!rc.waiter_enabled && role === 'manager') || (!rc.waiter_enabled && !rc.manager_enabled && role === 'admin');
      const myZone = data.user?.assigned_zone || 'All';

      if (!firstLoad) {
        (data.orders || []).forEach(o => {
          if (o.status === 'new' && !state.knownOrderIds.has(o.id) && handlesChef) {
            VoiceEngine.announceNewOrder(o.table_name, o.items);
            toast(`🔥 New Order ${o.order_code} — ${o.table_name} (${o.guest_name || 'Guest'})`);
            if (!$('#chefPopup').classList.contains('open')) openChefPopup(o);
          }
          if (o.status === 'ready' && !state.knownReadyIds.has(o.id) && handlesWaiter) {
            if (myZone === 'All' || o.table_zone === myZone || o.source === 'counter') {
              VoiceEngine.announceOrderReady(o.table_name, o.order_code);
              toast(`✅ Order ${o.order_code} Ready — ${o.table_name} (${o.guest_name || 'Guest'})`);
            }
          }
        });
        (data.service_pings || []).forEach(p => {
          if (!state.knownPingIds.has(p.id) && (handlesWaiter || role === 'manager' || role === 'admin')) {
            if (myZone === 'All' || p.table_zone === myZone) {
              VoiceEngine.announcePing(p.table_name, p.label);
              toast(`🔔 Service Request — ${p.table_name} (${p.guest_name || 'Guest'}): ${p.label}`);
            }
          }
        });
      }
      state.knownOrderIds = new Set((data.orders || []).map(o => o.id));
      state.knownReadyIds = new Set((data.orders || []).filter(o => o.status === 'ready').map(o => o.id));
      state.knownPingIds = new Set((data.service_pings || []).map(p => p.id));

      if (!firstLoad && isEditingForm()) return;
      render();
    } catch (e) {
      if (e.message.includes('Unauthorized')) showLogin();
    }
  }

  function openChefPopup(order) {
    state.activePopupOrderId = order.id;
    $('#cpTable').textContent = order.source === 'counter' ? `COUNTER · ${order.guest_name || 'Guest'}` : `TABLE ${order.table_name}`;
    $('#cpItems').innerHTML = `
      <div style="font-size:11px;color:var(--text-3);margin-bottom:6px">${esc(order.order_code)} · ${esc(order.table_zone)} · Guest: ${esc(order.guest_name || 'Guest')}</div>
      ${(order.items || []).map(i => `<div style="padding:3px 0"><b>${i.qty}×</b> ${esc(i.emoji||'🍛')} ${esc(i.name)} ${i.variant?'('+esc(i.variant)+')':''} ${i.addons?.length?'['+i.addons.map(esc).join(', ')+']':''}</div>`).join('')}
      ${order.notes ? `<div style="margin-top:8px;color:var(--amber)">📝 ${esc(order.notes)}</div>` : ''}
    `;
    $('#cpMsg').value = '';
    const rejBtn = $('#chefPopup .btn-danger');
    if (rejBtn) rejBtn.style.display = (effRole()==='chef' && state.data?.config?.chef_can_reject === false) ? 'none' : 'inline-flex';
    $('#chefPopup').classList.add('open');
  }

  function showLogin() {
    clearInterval(state.pollTimer);
    $('#loginScreen').classList.add('open');
    $('#consoleApp').style.display = 'none';
  }

  function render() {
    const d = state.data; if (!d) return;
    const cfg = d.config; const user = d.user; const role = effRole();

    $('#brandMark').innerHTML = cfg.logo_path ? `<img src="${esc(cfg.logo_path)}">` : esc(cfg.logo_emoji || '🍛');
    $('#brandName').textContent = cfg.name;
    $('#brandTag').textContent = cfg.tagline || cfg.shop_type;
    $('#roleName').textContent = user.name;
    $('#roleUser').textContent = `${user.role.toUpperCase()}${user.assigned_zone && user.assigned_zone!=='All' ? ' · ' + user.assigned_zone : ''}`;
    $('#roleIco').textContent = user.role.slice(0, 2).toUpperCase();

    const canPreview = ['superadmin', 'admin'].includes(user.role);
    $('#rolePreviewWrap').style.display = canPreview ? 'block' : 'none';
    $('#rolePreviewSel').value = state.previewRole;
    if (state.previewRole) {
      $('#previewBanner').style.display = 'flex';
      $('#previewBannerTxt').textContent = `👁️ Viewing ${state.previewRole.toUpperCase()} Interface (Logged in as ${user.role.toUpperCase()})`;
    } else $('#previewBanner').style.display = 'none';

    const subBan = $('#subBanner');
    if (cfg.subscription_expires_at) {
      const days = Math.ceil((new Date(cfg.subscription_expires_at).getTime() - Date.now()) / 86400000);
      if (days <= 7) {
        subBan.style.display = 'block';
        subBan.textContent = days <= 0 ? '⚠️ Subscription expired — contact Super Admin to renew.' : `⏳ Subscription renews in ${days} day(s) (${cfg.subscription_expires_at}).`;
      } else subBan.style.display = 'none';
    } else subBan.style.display = 'none';

    const dutyBtn = $('#dutyBtn');
    dutyBtn.className = `duty-pill ${user.on_duty ? 'duty-on' : 'duty-off'}`;
    dutyBtn.textContent = user.on_duty ? '🟢 On Duty' : '🕒 Clock In';

    const muted = VoiceEngine.isMuted();
    $('#voiceMuteBtn').className = muted ? 'v-off' : 'v-on';
    $('#voiceMuteBtn').innerHTML = muted ? '🔇 Muted' : '🔔🔊 On';

    const views = getViews(role);
    if (!views.find(v => v.id === state.view)) state.view = views[0].id;

    const newKds = d.orders.filter(o => ['new', 'prep'].includes(o.status)).length;
    const readyCnt = d.orders.filter(o => o.status === 'ready').length;
    const activeTablesCnt = d.dining_tables.filter(t => t.status === 'active').length;

    $('#nav').innerHTML = views.map(v => {
      const cnt = v.id === 'kitchen' ? newKds : v.id === 'delivery' ? readyCnt : v.id === 'matrix' ? activeTablesCnt : 0;
      return `<button class="nav-item ${v.id===state.view?'active':''}" onclick="App.nav('${v.id}')">
        <svg class="i"><use href="#i-${v.icon}"/></svg><span>${v.label}</span>
        ${v.merged ? `<span class="merged-tag">+${v.merged}</span>` : ''}
        ${cnt > 0 ? `<span class="badge-dot">${cnt}</span>` : ''}
      </button>`;
    }).join('');

    $('#pageTitle').textContent = views.find(v => v.id === state.view)?.label || 'Dashboard';
    $('#rolePill').textContent = role.toUpperCase();
    $('#pageSub').textContent = cfg.kitchen_paused ? '⏸️ Kitchen Paused' : `🟢 Live · ${activeTablesCnt} Active Tables`;

    $('#content').innerHTML = (RENDERERS[state.view] || RENDERERS.dashboard)();
    if (state.view === 'menu') bindDragAndDrop();
  }

  const RENDERERS = {
    subscription() {
      const cfg = state.data.config;
      const csvTables = ['orders', 'table_sessions', 'customers', 'reservations', 'inventory_items', 'menu_items', 'staff_users', 'dining_tables', 'customer_feedback', 'audit_logs'];
      return `
        <div class="card mb" style="border-color:var(--green)">
          <div class="card-head"><div><h3>📊 One-Click CSV Export</h3><div class="sub">Excel-ready exports (passwords never included)</div></div></div>
          <div class="card-body" style="display:flex;gap:8px;flex-wrap:wrap">
            ${csvTables.map(t => `<a class="btn btn-ghost btn-sm" href="${API.exportCsvUrl(t)}" download>⬇️ ${t}.csv</a>`).join('')}
          </div>
        </div>
        <div class="card">
          <div class="card-head"><div><h3>🛡️ Subscription & Quotas (Super Admin)</h3></div></div>
          <div class="card-body" style="max-width:580px">
            <div class="setting-row"><div class="txt"><b>Subscription Active</b><small>Uncheck to pause restaurant access</small></div><label class="switch"><input type="checkbox" id="sAct" ${cfg.subscription_active?'checked':''}><span class="slider"></span></label></div>
            <div class="field" style="margin-top:12px"><label>Renewal / Expiry Date</label><input id="sExp" type="date" value="${esc(cfg.subscription_expires_at || '')}"></div>
            <div class="form-row">
              <div class="field"><label>Max Staff</label><input id="sMS" type="number" value="${cfg.max_staff}"></div>
              <div class="field"><label>Max Tables</label><input id="sMT" type="number" value="${cfg.max_tables}"></div>
            </div>
            <div class="field"><label>Max Menu Items</label><input id="sMM" type="number" value="${cfg.max_menu_items}"></div>
            <button class="btn btn-primary" onclick="App.saveSubscription()">Save Subscription & Limits</button>
          </div>
        </div>
      `;
    },

    dashboard() {
      const d = state.data; const cfg = d.config;
      const todayStr = new Date().toDateString();
      const validOrders = d.orders.filter(o => o.status !== 'rejected');
      const todayOrders = validOrders.filter(o => new Date(o.created_at).toDateString() === todayStr);
      const rejected = d.orders.filter(o => o.status === 'rejected');
      const todayRev = todayOrders.reduce((s, o) => s + Number(o.total || 0), 0);
      const activeTables = d.dining_tables.filter(t => t.status === 'active').length;

      // 7-Day Weekly Trends
      const days = [];
      for (let i = 6; i >= 0; i--) {
        const dt = new Date(Date.now() - i * 86400000);
        const ds = dt.toDateString();
        const dayOrds = validOrders.filter(o => new Date(o.created_at).toDateString() === ds);
        days.push({
          label: dt.toLocaleDateString('en-IN', { weekday: 'short' }),
          count: dayOrds.length,
          rev: dayOrds.reduce((s, o) => s + Number(o.total || 0), 0)
        });
      }
      const maxRev = Math.max(1, ...days.map(x => x.rev));

      const prodMap = {};
      validOrders.forEach(o => (o.items || []).forEach(i => {
        if (!prodMap[i.name]) prodMap[i.name] = { name: i.name, emoji: i.emoji || '🍽️', qty: 0, rev: 0 };
        prodMap[i.name].qty += Number(i.qty || 1);
        prodMap[i.name].rev += Number(i.price || 0) * Number(i.qty || 1);
      }));
      const topProducts = Object.values(prodMap).sort((a, b) => b.qty - a.qty).slice(0, 8);
      const avgRating = d.feedback.length ? (d.feedback.reduce((s, f) => s + f.rating, 0) / d.feedback.length).toFixed(1) : '—';

      return `
        <div class="card mb" style="border-color:${cfg.kitchen_paused?'var(--red)':'var(--border)'}">
          <div class="card-head">
            <div><h3>${cfg.kitchen_paused ? '⏸️ Kitchen Orders Paused' : '🟢 Kitchen Open & Live'}</h3><div class="sub">EOD & Weekly Operations Overview</div></div>
            <div class="spacer"></div>
            <button class="btn btn-sm ${cfg.kitchen_paused?'btn-primary':'btn-danger'}" onclick="App.togglePause()">${cfg.kitchen_paused ? '▶ Resume Kitchen' : '⏸️ Pause Kitchen'}</button>
            <a class="btn btn-ghost btn-sm" href="${API.exportCsvUrl('orders')}" download>⬇️ Export CSV</a>
          </div>
        </div>

        <div class="grid g-kpi mb">
          <div class="stat"><div class="stat-label"><span class="dot"></span>Today Orders</div><div class="stat-val">${todayOrders.length}</div><div class="stat-foot">Value: ${money(todayRev)}</div></div>
          <div class="stat"><div class="stat-label"><span class="dot"></span>Active Tables</div><div class="stat-val">${activeTables} / ${d.dining_tables.length}</div><div class="stat-foot">Live Floor Plan Matrix</div></div>
          <div class="stat"><div class="stat-label"><span class="dot"></span>Rejected Orders</div><div class="stat-val" style="color:var(--red)">${rejected.length}</div><div class="stat-foot">Full Chef accountability</div></div>
          <div class="stat"><div class="stat-label"><span class="dot"></span>Avg Rating</div><div class="stat-val">⭐ ${avgRating}</div><div class="stat-foot">${d.feedback.length} guest reviews</div></div>
        </div>

        <div class="card mb">
          <div class="card-head"><div><h3>📈 7-Day Weekly Revenue & Order Trends</h3><div class="sub">Smooth 7-day sales curve · hover points for details</div></div></div>
          <div class="card-body">
            ${(() => {
              const pts = days.map((dy, i) => [(i / (days.length - 1)) * 100, 100 - (dy.rev / maxRev) * 90]);
              let path = `M${pts[0][0]},${pts[0][1]}`;
              for (let i = 0; i < pts.length - 1; i++) {
                const p0 = pts[i], p1 = pts[i + 1], cx = (p0[0] + p1[0]) / 2;
                path += ` C${cx},${p0[1]} ${cx},${p1[1]} ${p1[0]},${p1[1]}`;
              }
              const area = `${path} L100,100 L0,100 Z`;
              return `<div class="chart-wrap">
                <div class="chart-y"><span>${money(maxRev)}</span><span>${money(Math.round(maxRev*0.5))}</span><span>0</span></div>
                <div class="chart-main">
                  <div class="chart-area">
                    <svg class="chart-svg" width="100%" height="165" viewBox="0 0 100 100" preserveAspectRatio="none" style="display:block">
                      <defs><linearGradient id="rosGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--accent)" stop-opacity="0.24"/><stop offset="100%" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>
                      <line x1="0" y1="25" x2="100" y2="25" stroke="var(--line)" stroke-width="1" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
                      <line x1="0" y1="50" x2="100" y2="50" stroke="var(--line)" stroke-width="1" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
                      <line x1="0" y1="75" x2="100" y2="75" stroke="var(--line)" stroke-width="1" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
                      <path d="${area}" fill="url(#rosGrad)"/>
                      <path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
                    </svg>
                    ${pts.map((p, i) => `<div class="chart-dot" style="left:${p[0]}%;top:${p[1]}%" data-tip="${days[i].label}: ${money(days[i].rev)} (${days[i].count})"></div>`).join('')}
                  </div>
                  <div class="chart-x">${days.map(dy => `<span>${dy.label} (${dy.count})</span>`).join('')}</div>
                </div>
              </div>`;
            })()}
          </div>
        </div>

        <div class="grid g-2">
          <div class="card">
            <div class="card-head"><div><h3>🍽️ Top Dishes Sold</h3></div></div>
            <div class="table-wrap"><table><thead><tr><th>Dish</th><th>Qty</th><th>Sales</th></tr></thead><tbody>
              ${topProducts.map(p => `<tr><td><b>${esc(p.emoji)} ${esc(p.name)}</b></td><td><b>${p.qty}</b></td><td style="color:var(--accent)"><b>${money(p.rev)}</b></td></tr>`).join('') || '<tr><td colspan="3" class="cell-sub">No sales yet.</td></tr>'}
            </tbody></table></div>
          </div>
          <div class="card">
            <div class="card-head"><div><h3>❌ Rejection Accountability Log</h3></div></div>
            <div class="card-body" style="max-height:280px;overflow-y:auto">
              ${rejected.length ? rejected.slice(0, 15).map(r => `<div class="setting-row"><div class="txt">
                <b>${esc(r.order_code)} · ${esc(r.table_name)} — <span style="color:var(--red)">${esc(r.rejected_by || r.chef_name)}</span></b>
                <small>Reason: "${esc(r.rejected_reason)}" · ${new Date(r.created_at).toLocaleString()}</small>
              </div></div>`).join('') : '<div class="cell-sub">Zero rejected orders!</div>'}
            </div>
          </div>
        </div>
      `;
    },

    // ---- INTERACTIVE FLOOR PLAN MATRIX (Admin, Manager & Waiter) ----
    matrix() {
      const d = state.data;
      const sessionsById = {};
      (d.open_sessions || []).forEach(s => { sessionsById[s.id] = s; });
      const activeCnt = d.dining_tables.filter(t => t.status === 'active').length;
      const readyCnt = d.dining_tables.filter(t => t.status === 'ready').length;
      const cleanCnt = d.dining_tables.filter(t => t.status === 'cleaning').length;
      const resCnt = d.dining_tables.filter(t => t.status === 'reserved').length;

      return `
        ${renderPings(d.service_pings)}
        <div class="grid g-kpi mb">
          <div class="stat"><div class="stat-label"><span class="dot" style="background:var(--green)"></span>Ready to Serve</div><div class="stat-val">${readyCnt}</div></div>
          <div class="stat"><div class="stat-label"><span class="dot" style="background:var(--accent)"></span>Active Tables</div><div class="stat-val">${activeCnt}</div></div>
          <div class="stat"><div class="stat-label"><span class="dot" style="background:var(--blue)"></span>Reserved</div><div class="stat-val">${resCnt}</div></div>
          <div class="stat"><div class="stat-label"><span class="dot" style="background:var(--amber)"></span>Needs Cleaning</div><div class="stat-val">${cleanCnt}</div></div>
        </div>

        <div class="card">
          <div class="card-head">
            <div><h3>🗺️ Interactive Floor Plan Matrix</h3><div class="sub">Opt-In guests, inspect live table bills, or Opt-Out & Mark Cleaned</div></div>
            <div class="spacer"></div>
            <button class="btn btn-primary btn-sm" onclick="App.nav('counter')">+ Counter / Table Order</button>
          </div>
          <div class="card-body">
            <div class="matrix-grid">
              ${d.dining_tables.map(t => {
                const sess = t.active_session_id ? sessionsById[t.active_session_id] : null;
                const stBadge = {
                  ready: '<span class="badge b-green">Ready to Serve</span>',
                  active: '<span class="badge b-amber">Active Session</span>',
                  reserved: '<span class="badge b-blue">Reserved</span>',
                  cleaning: '<span class="badge b-red">Needs Cleaning</span>'
                }[t.status] || '';
                return `<div class="mx-card mx-${t.status}">
                  <div class="mx-top">
                    <div>
                      <div class="mx-name">${esc(t.name)}</div>
                      ${t.display_name ? `<div style="font-size:11.5px;color:var(--accent);font-weight:700">${esc(t.display_name)}</div>` : ''}
                      <div class="cell-sub">${t.seats} seats · ${esc(t.zone)}</div>
                    </div>
                    ${stBadge}
                  </div>
                  ${sess ? `<div style="background:var(--surface-2);padding:9px 11px;border-radius:10px">
                    <div class="cell-sub">Guest: <b>${esc(sess.guest_name)}</b></div>
                    <div class="mx-bill">${money(sess.grand_total)}</div>
                  </div>` : ''}
                  <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:auto">
                    ${t.status === 'ready' || t.status === 'reserved' ? `<button class="btn btn-primary btn-xs" style="flex:1" onclick="App.optInModal('${t.id}','${esc(t.name)}')">▶ Opt-In</button>` : ''}
                    ${t.status === 'active' ? `
                      <button class="btn btn-ghost btn-xs" style="flex:1" onclick="App.viewTableBill('${t.id}')">🧾 View Bill</button>
                      <button class="btn btn-danger btn-xs" style="flex:1" onclick="App.optOutModal('${t.id}','${esc(t.name)}')">✓ Opt-Out</button>
                    ` : ''}
                    ${t.status === 'cleaning' ? `<button class="btn btn-success btn-xs btn-block" onclick="App.markCleaned('${t.id}')">✨ Mark Cleaned & Ready</button>` : ''}
                  </div>
                </div>`;
              }).join('')}
            </div>
          </div>
        </div>
      `;
    },

    // ---- COUNTER / RECEPTIONIST ORDER MODE ----
    counter() {
      const d = state.data;
      const items = d.menu_items.filter(m => m.available);
      const sub = state.counterCart.reduce((s, l) => s + l.price * l.qty, 0);
      return `<div class="grid g-2">
        <div class="card">
          <div class="card-head"><div><h3>🛍️ Counter / Receptionist Order</h3><div class="sub">Walk-in, Takeaway, or Table POS — fires straight to Kitchen KDS</div></div></div>
          <div class="card-body">
            <div class="form-row">
              <div class="field"><label>Order Type / Table</label><select id="cntTable"><option value="">🛍️ Counter / Takeaway (No Table)</option>${d.dining_tables.map(t=>`<option value="${t.id}">📍 ${esc(t.name)} ${t.display_name?'('+esc(t.display_name)+')':''}</option>`).join('')}</select></div>
              <div class="field"><label>Guest Name *</label><input id="cntName" placeholder="e.g. Amit Patel"></div>
            </div>
            <div class="form-row">
              <div class="field"><label>Phone (Optional — Loyalty)</label><input id="cntPhone" placeholder="9876543210"></div>
              <div class="field"><label>Kitchen Notes</label><input id="cntNotes" placeholder="Less spicy, pack separate..."></div>
            </div>
            <div style="font-size:11.5px;font-weight:800;color:var(--text-3);margin:8px 0">TAP DISHES TO ADD</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px;max-height:340px;overflow-y:auto">
              ${items.map(m => `<button class="btn btn-ghost btn-sm" style="justify-content:flex-start;text-align:left;padding:9px" onclick="App.counterAdd('${m.id}')">
                <span>${esc(m.emoji||'🍛')}</span>
                <span style="flex:1;overflow:hidden;text-overflow:ellipsis">${esc(m.name)}</span>
                <b style="color:var(--accent)">${money(m.price)}</b>
              </button>`).join('')}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><div><h3>🧾 Current Order Ticket</h3></div><div class="spacer"></div><button class="btn btn-ghost btn-xs" onclick="App.counterClear()">Clear</button></div>
          <div class="card-body">
            ${state.counterCart.length ? state.counterCart.map((l, idx) => `<div class="setting-row">
              <div class="txt"><b>${esc(l.emoji)} ${esc(l.name)}</b><small>${money(l.price)} each</small></div>
              <button class="btn btn-ghost btn-xs" onclick="App.counterQty(${idx},-1)">−</button>
              <b>${l.qty}</b>
              <button class="btn btn-ghost btn-xs" onclick="App.counterQty(${idx},1)">+</button>
            </div>`).join('') : '<div class="note">Tap dishes on the left to build a Counter or Table order.</div>'}
            <div style="display:flex;justify-content:space-between;font-size:18px;font-weight:900;margin:16px 0">
              <span>Total</span><span style="color:var(--accent)">${money(sub)}</span>
            </div>
            <button class="btn btn-primary btn-block" onclick="App.submitCounterOrder()">🔥 Send Order to Kitchen</button>
          </div>
        </div>
      </div>`;
    },

    kitchen() {
      const d = state.data;
      const newO = d.orders.filter(o => o.status === 'new');
      const prepO = d.orders.filter(o => o.status === 'prep');
      const readyO = d.orders.filter(o => o.status === 'ready');

      return `<div class="kds">
        <div class="kds-col">
          <h4>1. Incoming Orders <span class="cnt">${newO.length}</span></h4>
          ${newO.map(o => `<div class="ticket t-new">
            <div class="tk-top"><span class="tk-table">${o.source==='counter'?'🛍️ ':''}${esc(o.table_name)}</span><span class="tk-time">${esc(o.order_code)}</span></div>
            <div class="cell-sub" style="margin-bottom:6px">Guest: ${esc(o.guest_name || 'Guest')}</div>
            <ul>${(o.items||[]).map(i => `<li><b>${i.qty}×</b> ${esc(i.emoji||'🍛')} ${esc(i.name)} ${i.variant?'('+esc(i.variant)+')':''}</li>`).join('')}</ul>
            ${o.notes ? `<div class="cell-sub">📝 ${esc(o.notes)}</div>` : ''}
            <div class="tk-actions"><button class="btn btn-primary btn-sm btn-block" onclick="App.openDecision('${o.id}')">⚡ Accept / Reject</button></div>
          </div>`).join('') || '<div class="cell-sub" style="text-align:center;padding:26px 0">Waiting for orders...</div>'}
        </div>

        <div class="kds-col">
          <h4>2. Preparing (Tap to Check Off) <span class="cnt">${prepO.length}</span></h4>
          ${prepO.map(o => {
            const elapsed = o.prep_started_at ? Math.floor((Date.now() - new Date(o.prep_started_at).getTime()) / 60000) : 0;
            const overdue = elapsed > (o.target_prep_mins || 15);
            return `<div class="ticket t-prep ${overdue ? 'overdue-ticket' : ''}">
              <div class="tk-top"><span class="tk-table">${esc(o.table_name)}</span><span class="badge ${overdue?'b-red':'b-amber'}">⏱ ${elapsed}m / ${o.target_prep_mins||15}m</span></div>
              <div style="margin:8px 0">
                ${(o.items||[]).map((i, idx) => `<div class="check-item ${i.checked?'done':''}" onclick="App.checkItem('${o.id}',${idx})">
                  <span>${i.checked?'☑️':'⬜'}</span><span><b>${i.qty}×</b> ${esc(i.emoji||'🍛')} ${esc(i.name)} ${i.variant?'('+esc(i.variant)+')':''}</span>
                </div>`).join('')}
              </div>
              <div class="tk-actions"><button class="btn btn-success btn-sm btn-block" onclick="App.status('${o.id}','ready')">✅ Mark Ready</button></div>
            </div>`;
          }).join('') || '<div class="cell-sub" style="text-align:center;padding:26px 0">No dishes cooking</div>'}
        </div>

        <div class="kds-col">
          <h4>3. Ready for Pickup <span class="cnt">${readyO.length}</span></h4>
          ${readyO.map(o => `<div class="ticket t-ready">
            <div class="tk-top"><span class="tk-table">${esc(o.table_name)}</span><span class="badge b-green">READY</span></div>
            <ul>${(o.items||[]).map(i => `<li><b>${i.qty}×</b> ${esc(i.emoji||'🍛')} ${esc(i.name)}</li>`).join('')}</ul>
            <div class="cell-sub">Zone: ${esc(o.table_zone)}</div>
          </div>`).join('') || '<div class="cell-sub" style="text-align:center;padding:26px 0">Pass is clear</div>'}
        </div>
      </div>`;
    },

    delivery() {
      const d = state.data;
      const myZone = d.user.assigned_zone || 'All';
      const ready = d.orders.filter(o => o.status === 'ready' && (myZone === 'All' || o.table_zone === myZone || o.source === 'counter'));
      const pings = d.service_pings.filter(p => myZone === 'All' || p.table_zone === myZone);
      return `
        ${renderPings(pings)}
        <div class="card">
          <div class="card-head"><div><h3>🛎️ Ready for Pickup & Delivery</h3><div class="sub">Zone: <b>${esc(myZone)}</b></div></div><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.nav('matrix')">🗺️ Table Matrix</button></div>
          <div class="card-body">
            ${ready.length ? `<div class="grid g-2">${ready.map(o => `<div class="pickup-card">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
                <span class="pickup-table-badge">📍 ${esc(o.table_name)}</span>
                <span class="cell-sub">${esc(o.table_zone)}</span>
              </div>
              <ul style="list-style:none;margin-bottom:12px">${(o.items||[]).map(i => `<li><b>${i.qty}×</b> ${esc(i.emoji||'🍛')} ${esc(i.name)} ${i.variant?'('+esc(i.variant)+')':''}</li>`).join('')}</ul>
              <button class="btn btn-primary btn-block" onclick="App.status('${o.id}','served')">✅ Delivered to ${esc(o.table_name)}</button>
            </div>`).join('')}</div>` : '<div class="note">No orders waiting at kitchen pass. 3x Voice alert fires automatically when Chef marks Ready.</div>'}
          </div>
        </div>
      `;
    },

    reservations() {
      const d = state.data;
      return `<div class="card">
        <div class="card-head"><div><h3>📅 Table Reservations (${d.reservations.length})</h3><div class="sub">Admin bookings & Advance Customer bookings</div></div><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.addResModal()">+ Book Table</button></div>
        <div class="table-wrap"><table><thead><tr><th>Guest</th><th>Table</th><th>Party</th><th>Date & Time</th><th>Status</th><th>Action</th></tr></thead><tbody>
          ${d.reservations.map(r => `<tr>
            <td><b>${esc(r.guest_name)}</b><div class="cell-sub">${esc(r.guest_phone)}</div></td>
            <td><b>${esc(r.table_name)}</b></td><td>${r.party_size}</td>
            <td>${new Date(r.reserved_for).toLocaleString()}</td>
            <td><span class="badge ${r.status==='confirmed'?'b-blue':r.status==='seated'?'b-green':r.status==='cancelled'?'b-red':'b-amber'}">${esc(r.status.toUpperCase())}</span></td>
            <td style="display:flex;gap:5px">
              ${r.status!=='seated' && r.status!=='cancelled' ? `<button class="btn btn-success btn-xs" onclick="App.resStatus('${r.id}','seated')">Seat Now</button>` : ''}
              ${r.status!=='cancelled' ? `<button class="btn btn-danger btn-xs" onclick="App.resStatus('${r.id}','cancelled')">Cancel</button>` : ''}
            </td>
          </tr>`).join('') || '<tr><td colspan="6" class="cell-sub">No reservations yet.</td></tr>'}
        </tbody></table></div>
      </div>`;
    },

    inventory() {
      const d = state.data;
      return `<div class="card">
        <div class="card-head"><div><h3>📦 Inventory & Kitchen Stock</h3><div class="sub">Track ingredients & supplies with low-stock alerts</div></div><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.addInvModal()">+ Add Stock Item</button></div>
        <div class="table-wrap"><table><thead><tr><th>Item</th><th>Category</th><th>In Stock</th><th>Alert Below</th><th>Quick Adjust</th></tr></thead><tbody>
          ${d.inventory.map(it => {
            const low = Number(it.quantity) <= Number(it.min_threshold);
            return `<tr>
              <td><b>${esc(it.name)}</b> ${low?'<span class="badge b-red">LOW</span>':''}</td>
              <td>${esc(it.category)}</td>
              <td><b style="font-size:15px;color:${low?'var(--red)':'var(--green)'}">${it.quantity} ${esc(it.unit)}</b></td>
              <td>${it.min_threshold} ${esc(it.unit)}</td>
              <td style="display:flex;gap:5px">
                <button class="btn btn-ghost btn-xs" onclick="App.adjInv('${it.id}',-1)">−1</button>
                <button class="btn btn-ghost btn-xs" onclick="App.adjInv('${it.id}',1)">+1</button>
                <button class="btn btn-ghost btn-xs" onclick="App.adjInv('${it.id}',5)">+5</button>
                <button class="btn btn-danger btn-xs" onclick="App.delInv('${it.id}')">✕</button>
              </td>
            </tr>`;
          }).join('') || '<tr><td colspan="5" class="cell-sub">No inventory items yet.</td></tr>'}
        </tbody></table></div>
      </div>`;
    },

    customers() {
      const d = state.data;
      return `<div class="card">
        <div class="card-head"><div><h3>👑 Customers & Loyalty Tiers (${d.customers.length})</h3><div class="sub">Registered guests who qualify for Loyalty Tiers & Advance Reservations</div></div><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.addCustModal()">+ Register Customer</button></div>
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th>Loyalty Tier</th><th>Visits</th><th>Lifetime Spend</th></tr></thead><tbody>
          ${d.customers.map(c => `<tr>
            <td><b>${esc(c.name)}</b></td><td><code>${esc(c.phone)}</code></td>
            <td><span class="badge b-violet">👑 ${esc(c.tier)}</span></td>
            <td>${c.visits}</td><td style="color:var(--accent)"><b>${money(c.lifetime_spend)}</b></td>
          </tr>`).join('') || '<tr><td colspan="5" class="cell-sub">No registered customers yet.</td></tr>'}
        </tbody></table></div>
      </div>`;
    },

    mail() {
      const mc = state.data.config.mail_config || {};
      return `<div class="card"><div class="card-head"><div><h3>📧 Pluggable Mail App — Weekly Owner Reports</h3><div class="sub">Connect any Mail App Webhook or Resend API without hardcoding</div></div><div class="spacer"></div><button class="btn btn-success btn-sm" onclick="App.sendTestReport()">▶ Send Test Weekly Report</button></div>
      <div class="card-body" style="max-width:600px">
        <div class="setting-row"><div class="txt"><b>Enable Weekly Email Reports</b></div><label class="switch"><input type="checkbox" id="mEn" ${mc.enabled?'checked':''}><span class="slider"></span></label></div>
        <div class="form-row" style="margin-top:12px">
          <div class="field"><label>Mail Provider</label><select id="mProv"><option value="webhook" ${mc.provider==='webhook'?'selected':''}>Custom Mail App / Webhook URL</option><option value="resend" ${mc.provider==='resend'?'selected':''}>Resend Email API</option></select></div>
          <div class="field"><label>Report Day</label><select id="mDay">${['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map(dy=>`<option ${mc.report_day===dy?'selected':''}>${dy}</option>`).join('')}</select></div>
        </div>
        <div class="field"><label>Owner Email Address</label><input id="mEmail" type="email" value="${esc(mc.owner_email||'')}" placeholder="owner@restaurant.com"></div>
        <div class="field"><label>Webhook / Mail App Endpoint URL (Optional)</label><input id="mUrl" value="${esc(mc.endpoint_url||'')}" placeholder="https://hook.make.com/... or your mail app URL"></div>
        <div class="field"><label>API Key / Bearer Token (Optional)</label><input id="mKey" type="password" value="${esc(mc.api_key||'')}" placeholder="re_... or webhook secret"></div>
        <div class="form-row">
          <label class="opt-row"><input type="checkbox" id="mIncS" ${mc.include_sales!==false?'checked':''}><span>Include Sales</span></label>
          <label class="opt-row"><input type="checkbox" id="mIncR" ${mc.include_rejections!==false?'checked':''}><span>Include Rejections</span></label>
        </div>
        <button class="btn btn-primary" onclick="App.saveMailConfig()">Save Mail App Settings</button>
      </div></div>`;
    },

    menu() {
      const d = state.data; const cats = d.categories;
      const activeCat = cats.find(c => c.id === state.menuCatId) || cats[0];
      state.menuCatId = activeCat?.id || null;
      const items = activeCat ? d.menu_items.filter(m => m.category_id === activeCat.id) : [];
      const canFull = ['superadmin', 'admin', 'manager'].includes(effRole()) || (effRole() === 'chef' && getRC().chef_can_edit_menu);

      return `<div class="card">
        <div class="card-head"><div><h3>Menu, Descriptions & 3D Dish Editor</h3><div class="sub">${d.menu_items.length} / ${d.config.max_menu_items} dishes</div></div><div class="spacer"></div>${canFull ? `<button class="btn btn-primary btn-sm" onclick="App.itemModal()">+ Add Dish</button>` : `<span class="badge b-amber">Chef Stock Mode</span>`}</div>
        <div class="card-body"><div class="menu-grid-editor">
          <div>
            <div class="cat-list">
              ${cats.map(c => `<div class="cat-item ${c.id===activeCat?.id?'active':''}" draggable="true" data-drag="cat" data-id="${c.id}" onclick="App.selectCat('${c.id}')">
                <span>⠿</span><span>${esc(c.emoji)}</span><span style="flex:1;font-weight:600;font-size:12.5px">${esc(c.name)}</span>
                ${canFull?`<button class="btn btn-xs" onclick="event.stopPropagation();App.catModal('${c.id}')">✏️</button>`:''}
              </div>`).join('')}
            </div>
            ${canFull ? `<button class="btn btn-ghost btn-sm btn-block" style="margin-top:8px" onclick="App.catModal()">+ New Category</button>` : ''}
          </div>
          <div>
            ${activeCat ? `
              <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
                <b style="flex:1">${esc(activeCat.emoji)} ${esc(activeCat.name)}</b>
                ${canFull ? `<button class="btn btn-danger btn-xs" onclick="App.deleteCat('${activeCat.id}')">Delete Category</button>` : ''}
              </div>
              <div class="items-grid">
                ${items.map(m => `<div class="item-card ${m.available?'':'off'}" draggable="true" data-drag="item" data-id="${m.id}">
                  <div style="display:flex;gap:10px;align-items:center;margin-bottom:8px">
                    <div class="upload-preview">${m.photo_path?`<img src="${esc(m.photo_path)}" style="width:100%;height:100%;object-fit:cover">`:esc(m.emoji)}</div>
                    <div style="flex:1;min-width:0">
                      <b style="font-size:13px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(m.name)}</b>
                      <div style="color:var(--accent);font-weight:800">${money(m.price)} ${m.model_3d_path?'<span class="badge b-violet" style="font-size:9px">3D</span>':''}</div>
                    </div>
                  </div>
                  <div class="cell-sub" style="margin-bottom:8px">${esc(m.description||'No description')}</div>
                  <div style="display:flex;gap:5px;flex-wrap:wrap">
                    <button class="btn btn-xs ${m.available?'btn-ghost':'btn-danger'}" onclick="App.toggle86('${m.id}',${!m.available})">${m.available?'86 Out':'Restore'}</button>
                    <button class="btn btn-ghost btn-xs" onclick="App.setStockModal('${m.id}')">Qty</button>
                    ${canFull ? `<button class="btn btn-ghost btn-xs" onclick="App.itemModal('${m.id}')">Edit</button>` : ''}
                  </div>
                </div>`).join('')}
              </div>
            ` : '<div class="note">Create a category first.</div>'}
          </div>
        </div></div>
      </div>`;
    },

    tables() {
      const d = state.data; const cfg = d.config;
      const isAdmin = ['superadmin', 'admin'].includes(effRole());
      return `
        ${isAdmin ? `<div class="card mb"><div class="card-head"><div><h3>📍 Strict Geofencing & Out-of-Area Popup</h3><div class="sub">Blocks QR menu immediately if scanned outside your radius</div></div><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.pickGPS()">📍 Pick My Current Location</button></div>
        <div class="card-body">
          <div class="form-row"><div class="field"><label>Latitude</label><input id="gLat" type="number" step="0.000001" value="${cfg.geo_lat}"></div><div class="field"><label>Longitude</label><input id="gLng" type="number" step="0.000001" value="${cfg.geo_lng}"></div></div>
          <div class="form-row"><div class="field"><label>Allowed Radius (meters)</label><input id="gRad" type="number" value="${cfg.geo_radius_m}"></div><div class="setting-row" style="border:none"><div class="txt"><b>Enforce Geofencing on QR Open</b></div><label class="switch"><input type="checkbox" id="gEn" ${cfg.geo_enabled?'checked':''}><span class="slider"></span></label></div></div>
          <div class="field"><label>Out-of-Area Popup Title</label><input id="gTitle" value="${esc(cfg.geo_block_title || 'You Are Outside Our Dining Area')}"></div>
          <div class="field"><label>Out-of-Area Custom Message</label><textarea id="gMsg" rows="2">${esc(cfg.geo_block_msg || '')}</textarea></div>
          <div class="field"><label>Custom Links (One per line: Label | https://url)</label><textarea id="gLinks" rows="3">${esc((cfg.geo_links || []).map(l => `${l.label} | ${l.url}`).join('\n'))}</textarea></div>
          <button class="btn btn-primary btn-sm" onclick="App.saveGeo()">Save Geofence & Links</button>
        </div></div>` : ''}
        <div class="card"><div class="card-head"><div><h3>Tables & Printable QRs</h3><div class="sub">${d.dining_tables.length} / ${cfg.max_tables} tables</div></div><div class="spacer"></div><button class="btn btn-ghost btn-sm" onclick="App.printQRs()">🖨️ Print All QRs</button>${['superadmin','admin','manager'].includes(effRole())?`<button class="btn btn-primary btn-sm" onclick="App.addTableModal()">+ Add Table</button>`:''}</div>
        <div class="card-body"><div class="tables-grid">
          ${d.dining_tables.map(t => `<div class="table-card">
            <div class="tc-name">${esc(t.name)}</div>${t.display_name?`<div style="font-size:12px;font-weight:700;color:var(--accent)">${esc(t.display_name)}</div>`:""}
            <div class="cell-sub">${t.seats} seats · ${esc(t.zone)}</div>
            <div class="qr-box"><img src="${App.qrUrl(t.name)}" alt="QR"></div>
            <div style="display:flex;gap:6px;justify-content:center">
              <button class="btn btn-ghost btn-xs" onclick="App.openCustomer('${esc(t.name)}')">📱 Open QR</button>
              ${['superadmin','admin','manager'].includes(effRole())?`<button class="btn btn-danger btn-xs" onclick="App.deleteTable('${t.id}')">Delete</button>`:''}
            </div>
          </div>`).join('')}
        </div></div></div>`;
    },

    offers() {
      const d = state.data;
      const list = d.offers || [];
      return `<div class="card">
        <div class="card-head"><div><h3>🎁 Live Offers Manager (${list.length})</h3><div class="sub">Displayed on Table QR Menus and your Public Website</div></div><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.offerModal()">+ Add Offer</button></div>
        <div class="card-body">
          ${list.map(o => `<div class="setting-row">
            <span class="badge b-amber">${esc(o.badge)}</span>
            <div class="txt"><b>${esc(o.title)} · <code>${esc(o.code)}</code></b><small>${esc(o.description)} ${o.valid_until ? '· Valid till ' + esc(o.valid_until) : ''}</small></div>
            <label class="switch"><input type="checkbox" ${o.active?'checked':''} onchange="App.toggleOffer('${o.id}',this.checked)"><span class="slider"></span></label>
            <button class="btn btn-ghost btn-xs" onclick="App.offerModal('${o.id}')">Edit</button>
            <button class="btn btn-danger btn-xs" onclick="App.deleteOffer('${o.id}')">✕</button>
          </div>`).join('') || '<div class="note">No offers created yet. Click "+ Add Offer" to create your first promo.</div>'}
        </div>
      </div>`;
    },

    website() {
      const d = state.data;
      const cfg = d.config || {};
      const wc = cfg.website_config || {};
      const isLive = wc.enabled !== false;
      const items = d.menu_items || [];
      const featCnt = items.filter(m => m.web_featured).length;

      return `
        <div class="card mb" style="border-color:${isLive?'var(--ok)':'var(--warn)'}">
          <div class="card-head">
            <div>
              <h3>🌐 Public Website Editor &amp; Live Control</h3>
              <div class="sub">Status: <b style="color:${isLive?'var(--ok)':'var(--warn)'}">${isLive ? '🟢 LIVE & PUBLIC' : '⏸️ OFFLINE (MAINTENANCE)'}</b> · Smart Version v${cfg.website_version || 1}</div>
            </div>
            <div class="spacer"></div>
            <button class="btn btn-sm ${isLive?'btn-danger':'btn-success'}" onclick="App.publishWebsiteLive(${!isLive})">${isLive ? '⏸️ Take Offline' : '🚀 Go Live'}</button>
            <button class="btn btn-primary btn-sm" onclick="App.publishWebsiteLive(true)">⚡ Publish Live Update Now</button>
            <a href="/website" target="_blank" class="btn btn-ghost btn-sm">↗ Open /website</a>
          </div>
          <div style="display:flex;gap:6px;padding:10px 18px;background:var(--panel-2);border-top:1px solid var(--line)">
            <button class="btn btn-xs ${state.webTab==='live'?'btn-primary':'btn-ghost'}" onclick="App.setWebTab('live')">⚙️ Settings &amp; Refresh Timer</button>
            <button class="btn btn-xs ${state.webTab==='grid'?'btn-primary':'btn-ghost'}" onclick="App.setWebTab('grid')">🖼️ 4×4 Grid vs 1×1 List (${featCnt} Featured)</button>
            <button class="btn btn-xs ${state.webTab==='contact'?'btn-primary':'btn-ghost'}" onclick="App.setWebTab('contact')">📍 Contact &amp; Map</button>
          </div>
        </div>

        ${state.webTab === 'grid' ? `<div class="card">
          <div class="card-head"><div><h3>🖼️ Choose Dishes for 4×4 Featured Grid vs 1×1 Compact List</h3><div class="sub">All DB dishes show on your public website (even if currently unavailable, marked with an Unavailable badge)</div></div></div>
          <div class="table-wrap"><table><thead><tr><th>Dish</th><th>Price</th><th>DB Status</th><th>Website Placement</th></tr></thead><tbody>
            ${items.map(m => `<tr>
              <td><b>${esc(m.emoji||'🍛')} ${esc(m.name)}</b><div class="cell-sub">${esc(m.description||'')}</div></td>
              <td><b>${money(m.price)}</b></td>
              <td><span class="badge ${m.available?'b-green':'b-red'}">${m.available?'Available':'Unavailable'}</span></td>
              <td>
                <button class="btn btn-xs ${m.web_featured?'btn-primary':'btn-ghost'}" onclick="App.toggleWebFeatured('${m.id}',${!m.web_featured})">
                  ${m.web_featured ? '★ 4×4 Featured Grid' : '1×1 Compact List (Tap to Feature)'}
                </button>
              </td>
            </tr>`).join('') || '<tr><td colspan="4" class="cell-sub">No dishes in menu yet.</td></tr>'}
          </tbody></table></div>
        </div>` : state.webTab === 'contact' ? `<div class="card">
          <div class="card-head"><div><h3>📍 Public Website Contact &amp; Interactive Map</h3></div></div>
          <div class="card-body" style="max-width:660px">
            <div class="form-row">
              <div class="field"><label>Public Phone Number</label><input id="wPhone" value="${esc(wc.phone||'')}"></div>
              <div class="field"><label>WhatsApp Number (digits only)</label><input id="wWa" value="${esc(wc.whatsapp||'')}"></div>
            </div>
            <div class="form-row">
              <div class="field"><label>Public Contact Email</label><input id="wEmail" value="${esc(wc.email||'')}"></div>
              <div class="field"><label>Map Mode</label><select id="wMapMode">
                <option value="query" ${wc.map_mode==='query'?'selected':''}>City / Address Query</option>
                <option value="coords" ${wc.map_mode==='coords'?'selected':''}>Latitude / Longitude</option>
                <option value="embed" ${wc.map_mode==='embed'?'selected':''}>Google Maps Embed URL</option>
              </select></div>
            </div>
            <div class="field"><label>Full Street Address</label><textarea id="wAddr" rows="2">${esc(wc.address||'')}</textarea></div>
            <div class="field"><label>Map Search Query</label><input id="wMapQ" value="${esc(wc.map_query||'')}"></div>
            <div class="form-row">
              <div class="field"><label>Map Latitude</label><input id="wLat" value="${esc(wc.map_lat||'')}"></div>
              <div class="field"><label>Map Longitude</label><input id="wLng" value="${esc(wc.map_lng||'')}"></div>
            </div>
            <div class="field"><label>Google Maps Embed URL (optional)</label><input id="wEmb" value="${esc(wc.map_embed||'')}"></div>
            <button class="btn btn-primary" onclick="App.saveWebsiteConfig()">Save Contact &amp; Publish</button>
          </div>
        </div>` : `<div class="card">
          <div class="card-head"><div><h3>⚙️ Hero, SEO &amp; Smart Versioned Refresh Timer</h3></div></div>
          <div class="card-body" style="max-width:660px">
            <div class="form-row">
              <div class="field"><label>Hero Background Image URL</label><input id="wHero" value="${esc(wc.hero_image||'')}"></div>
              <div class="field"><label>Website Version Check Timer (sec, min 15s)</label><input id="wRef" type="number" min="15" max="600" value="${cfg.website_refresh_sec||60}"></div>
            </div>
            <div class="field"><label>SEO Meta Description</label><textarea id="wSeo" rows="2">${esc(wc.seo_description||'')}</textarea></div>
            <button class="btn btn-primary" onclick="App.saveWebsiteConfig()">Save &amp; Publish Live</button>
          </div>
        </div>`}
      `;
    },

    services() {
      const d = state.data;
      return `<div class="card">
        <div class="card-head"><div><h3>🛎️ Custom Optional Services</h3><div class="sub">Free or paid buttons with Qty & 60s cooldown on customer screen</div></div><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.addServiceModal()">+ Add Service</button></div>
        <div class="card-body">
          ${d.custom_services.map(s => `<div class="setting-row">
            <span style="font-size:22px">${esc(s.emoji)}</span>
            <div class="txt"><b>${esc(s.label)}</b><small>${Number(s.price||0)>0 ? "Charge: " + money(s.price) : "Free Service"}</small></div>
            <button class="btn btn-danger btn-xs" onclick="App.deleteService('${s.id}')">Delete</button>
          </div>`).join('') || '<div class="note">No custom services added yet.</div>'}
        </div>
      </div>`;
    },

    feedback() {
      const d = state.data;
      return `<div class="card">
        <div class="card-head"><div><h3>⭐ Customer Feedback (${d.feedback.length})</h3></div><div class="spacer"></div><a class="btn btn-ghost btn-sm" href="${API.exportCsvUrl('customer_feedback')}" download>⬇️ Export CSV</a></div>
        <div class="card-body">
          ${d.feedback.map(f => `<div class="setting-row"><div class="txt">
            <b>Table ${esc(f.table_name)} · ${esc(f.guest_name||'Guest')} · ${'★'.repeat(f.rating)}${'☆'.repeat(5-f.rating)}</b>
            <small>${esc(f.message || 'No message')} · ${new Date(f.created_at).toLocaleString()}</small>
          </div></div>`).join('') || '<div class="note">No feedback yet.</div>'}
        </div>
      </div>`;
    },

    staff() {
      const d = state.data; const rc = getRC();
      return `
        <div class="card mb"><div class="card-head"><h3>Role Controls & Failover</h3></div><div class="card-body">
          <div class="setting-row"><div class="txt"><b>Chef Role</b></div><label class="switch"><input type="checkbox" ${rc.chef_enabled?'checked':''} onchange="App.toggleRole('chef_enabled',this.checked)"><span class="slider"></span></label></div>
          <div class="setting-row"><div class="txt"><b>Waiter Role</b></div><label class="switch"><input type="checkbox" ${rc.waiter_enabled?'checked':''} onchange="App.toggleRole('waiter_enabled',this.checked)"><span class="slider"></span></label></div>
          <div class="setting-row"><div class="txt"><b>Manager Role</b></div><label class="switch"><input type="checkbox" ${rc.manager_enabled?'checked':''} onchange="App.toggleRole('manager_enabled',this.checked)"><span class="slider"></span></label></div>
          <div class="setting-row"><div class="txt"><b>Allow Chef Full Menu Edit</b></div><label class="switch"><input type="checkbox" ${rc.chef_can_edit_menu?'checked':''} onchange="App.toggleRole('chef_can_edit_menu',this.checked)"><span class="slider"></span></label></div>
          <div class="setting-row"><div class="txt"><b>Allow Chef to Reject Orders</b><small>Turn OFF so Chef cannot reject incoming orders</small></div><label class="switch"><input type="checkbox" ${d.config.chef_can_reject!==false?'checked':''} onchange="App.toggleChefReject(this.checked)"><span class="slider"></span></label></div>
        </div></div>
        <div class="card"><div class="card-head"><div><h3>Staff Accounts (${d.staff_users.length} / ${d.config.max_staff})</h3></div><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.addStaffModal()">+ Add Staff (Min 6-char pass)</button></div>
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Login ID</th><th>Role</th><th>Zone</th><th>Shift</th><th>Action</th></tr></thead><tbody>
          ${d.staff_users.map(u => `<tr>
            <td><b>${esc(u.name)}</b></td><td><code>${esc(u.login_id)}</code></td>
            <td><span class="badge b-blue">${esc(u.role.toUpperCase())}</span></td>
            <td>${esc(u.assigned_zone || 'All')}</td>
            <td><span class="badge ${u.on_duty?'b-green':'b-slate'}">${u.on_duty?'On Duty':'Off'}</span></td>
            <td>${u.role!=='superadmin'?`<button class="btn btn-danger btn-xs" onclick="App.deleteStaff('${u.id}')">Remove</button>`:'—'}</td>
          </tr>`).join('')}
        </tbody></table></div></div>`;
    },

    branding() {
      const cfg = state.data.config;
      const accents = [
        ['en-IN','Indian English (en-IN)'], ['hi-IN','Hindi (hi-IN)'], ['gu-IN','Gujarati (gu-IN)'],
        ['en-GB','British English (en-GB)'], ['en-US','US English (en-US)'], ['en-AU','Australian English (en-AU)']
      ];
      return `<div class="card"><div class="card-head"><h3>🎨 Branding, Voice Accent & Languages</h3></div><div class="card-body" style="max-width:620px">
        <div class="form-row"><div class="field"><label>Restaurant Name</label><input id="bName" value="${esc(cfg.name)}"></div><div class="field"><label>Shop Type</label><input id="bType" value="${esc(cfg.shop_type)}"></div></div>
        <div class="field"><label>Tagline</label><input id="bTag" value="${esc(cfg.tagline)}"></div>
        <div class="field"><label>Custom Welcome Message (Shown on QR Open)</label><input id="bWel" value="${esc(cfg.welcome_msg||'')}"></div>
        <div class="form-row">
          <div class="field"><label>Logo Emoji</label><input id="bEmoji" value="${esc(cfg.logo_emoji)}" maxlength="4"></div>
          <div class="field"><label>Accent Color</label><input id="bColor" type="color" value="${esc(cfg.accent_color)}" style="height:40px"></div>
        </div>
        <div class="field"><label>Upload Logo</label><div class="upload-box"><div class="upload-preview" id="logoPrev">${cfg.logo_path?`<img src="${esc(cfg.logo_path)}" style="width:100%;height:100%;object-fit:cover">`:'🖼️'}</div><input type="file" accept="image/*" onchange="App.uploadAsset(this,'branding','bLogoPath','logoPrev')"><input type="hidden" id="bLogoPath" value="${esc(cfg.logo_path || '')}"></div></div>
        <div class="field"><label>Upload Promo Banner</label><div class="upload-box"><div class="upload-preview" id="banPrev">${cfg.banner_path?`<img src="${esc(cfg.banner_path)}" style="width:100%;height:100%;object-fit:cover">`:'🏷️'}</div><input type="file" accept="image/*" onchange="App.uploadAsset(this,'branding','bBanPath','banPrev')"><input type="hidden" id="bBanPath" value="${esc(cfg.banner_path || '')}"></div></div>
        <div class="form-row">
          <div class="field"><label>Banner Title</label><input id="bBanTitle" value="${esc(cfg.banner_title || '')}"></div>
          <div class="field"><label>Voice Alert Accent</label><select id="bVoice">${accents.map(([v,l])=>`<option value="${v}" ${cfg.voice_accent===v?'selected':''}>${l}</option>`).join('')}</select></div>
        </div>
        <div class="field"><label>Enabled Menu Languages (code:Label, comma separated)</label><input id="bLangs" value="${esc((cfg.languages || [{code:'en',label:'English'},{code:'hi',label:'हिंदी'},{code:'gu',label:'ગુજરાતી'}]).map(l=>`${l.code}:${l.label}`).join(', '))}"></div>
        <div class="form-row">
          <div class="field"><label>Currency</label><input id="bCur" value="${esc(cfg.currency || '₹')}"></div>
          <div class="setting-row" style="border:none"><div class="txt"><b>Show "Request Bill"</b></div><label class="switch"><input type="checkbox" id="bReqBill" ${cfg.show_request_bill_btn?'checked':''}><span class="slider"></span></label></div>
        </div>
        <button class="btn btn-primary" onclick="App.saveBranding()">Save All Branding & Voice</button>
      </div></div>
      <div class="card" style="margin-top:12px">
        <div class="card-head"><div><h3>⏱️ Daily Live Hours, Refresh Timers &amp; Customer Theme</h3><div class="sub">Control peak-time speed, daily open/close timing, and lock the Customer QR theme</div></div></div>
        <div class="card-body" style="max-width:620px">
          <div class="form-row">
            <div class="field"><label>Daily Open Time</label><input id="opOpen" type="time" value="${esc(cfg.open_time||'11:00')}"></div>
            <div class="field"><label>Daily Close Time</label><input id="opClose" type="time" value="${esc(cfg.close_time||'23:00')}"></div>
          </div>
          <div class="setting-row"><div class="txt"><b>Enforce Operating Hours</b><small>Block customer QR orders outside daily open/close hours</small></div><label class="switch"><input type="checkbox" id="opEnf" ${cfg.enforce_hours?'checked':''}><span class="slider"></span></label></div>
          <div class="form-row" style="margin-top:12px">
            <div class="field"><label>Dashboard Refresh Timer (sec, min 5s)</label><input id="opDashSec" type="number" min="5" max="300" value="${cfg.dashboard_refresh_sec||15}"></div>
            <div class="field"><label>QR Menu Smart-Check Timer (sec, min 10s)</label><input id="opMenuSec" type="number" min="10" max="300" value="${cfg.menu_check_sec||30}"></div>
          </div>
          <div class="field"><label>Locked Customer QR Theme (Customers cannot change this)</label>
            <select id="opCustTheme">
              ${['midnight','sunset','arctic','mocha','neon'].map(t=>`<option value="${t}" ${(cfg.customer_theme||'midnight')===t?'selected':''}>B1 Orbital: ${t.charAt(0).toUpperCase()+t.slice(1)}</option>`).join('')}
            </select>
          </div>
          <button class="btn btn-primary" onclick="App.saveOperations()">Save Timings, Timers &amp; Customer Theme</button>
        </div>
      </div>
      <div class="card" style="margin-top:12px">
        <div class="card-head"><div><h3>🎨 Browser Theme & Custom Colors (Staff B2)</h3><div class="sub">Saved in your browser — pick a preset, follow your OS/browser, or create your own colors</div></div><div class="spacer"></div><button class="btn btn-ghost btn-sm" onclick="App.openCustomThemeModal()">🖌️ Custom Theme Picker</button></div>
        <div class="card-body">
          <div class="theme-chips">
            <button class="theme-chip" data-mode="arctic" onclick="App.setTheme('arctic')"><span class="swatch sw-arctic"></span>Arctic (Default)</button>
            <button class="theme-chip" data-mode="midnight" onclick="App.setTheme('midnight')"><span class="swatch sw-midnight"></span>Midnight</button>
            <button class="theme-chip" data-mode="sunset" onclick="App.setTheme('sunset')"><span class="swatch sw-sunset"></span>Sunset</button>
            <button class="theme-chip" data-mode="mocha" onclick="App.setTheme('mocha')"><span class="swatch sw-mocha"></span>Mocha</button>
            <button class="theme-chip" data-mode="neon" onclick="App.setTheme('neon')"><span class="swatch sw-neon"></span>Neon</button>
            <button class="theme-chip" data-mode="auto" onclick="App.setTheme('auto')"><span class="swatch sw-auto"></span>Browser Auto</button>
            <button class="theme-chip" data-mode="custom" onclick="App.openCustomThemeModal()"><span class="swatch sw-custom"></span>Custom</button>
          </div>
        </div>
      </div>`;
    }
  };

  function renderPings(pings) {
    if (!pings?.length) return '';
    return `<div class="card mb" style="border-color:var(--amber)"><div class="card-body" style="padding:12px 16px">
      <div style="font-size:11px;font-weight:800;color:var(--amber);margin-bottom:5px">LIVE TABLE REQUESTS</div>
      ${pings.map(p => `<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0">
        <span>🔔 <b>Table ${esc(p.table_name)}</b> (${esc(p.table_zone)}) — ${esc(p.label)}</span>
        <button class="btn btn-ghost btn-xs" onclick="App.resolvePing('${p.id}')">Done ✓</button>
      </div>`).join('')}
    </div></div>`;
  }

  function bindDragAndDrop() {
    $$('[draggable="true"]').forEach(el => {
      el.addEventListener('dragstart', () => { state.dragData = { type: el.dataset.drag, id: el.dataset.id }; el.classList.add('dragging'); });
      el.addEventListener('dragend', () => { el.classList.remove('dragging'); $$('.drag-over').forEach(x => x.classList.remove('drag-over')); });
      el.addEventListener('dragover', e => { if (state.dragData?.type === el.dataset.drag && state.dragData.id !== el.dataset.id) { e.preventDefault(); el.classList.add('drag-over'); } });
      el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
      el.addEventListener('drop', async e => {
        e.preventDefault(); el.classList.remove('drag-over');
        if (!state.dragData || state.dragData.type !== el.dataset.drag || state.dragData.id === el.dataset.id) return;
        const d = state.data;
        const list = state.dragData.type === 'cat' ? [...d.categories] : d.menu_items.filter(m => m.category_id === state.menuCatId);
        const f = list.findIndex(x => x.id === state.dragData.id), t = list.findIndex(x => x.id === el.dataset.id);
        if (f < 0 || t < 0) return;
        const [moved] = list.splice(f, 1); list.splice(t, 0, moved);
        await API.action('reorder', { table: state.dragData.type === 'cat' ? 'categories' : 'menu_items', ids: list.map(x => x.id) });
        toast('Order updated'); syncConsole(true);
      });
    });
  }

  async function run(fn) { try { await fn(); } catch (e) { toast(e.message); } }

  window.App = {
    async login() {
      const btn = $('#loginBtn'); btn.disabled = true; btn.textContent = 'Signing in...';
      try {
        await API.login($('#loginIdInput').value.trim(), $('#loginPassInput').value);
        $('#loginScreen').classList.remove('open'); $('#consoleApp').style.display = 'flex';
        $('#loginPassInput').value = '';
        await syncConsole(true);

      } catch (e) { toast(e.message); } finally { btn.disabled = false; btn.textContent = 'Sign In Securely'; }
    },
    async logout() { await API.logout(); showLogin(); },
    changePassModal() {
      openModal('🔑 Account Credentials (Email & Password)', 'Verify your current password to update Login ID or Password', `
        <div class="field"><label>Current Password *</label><input id="cpOld" type="password" placeholder="Required to save changes"></div>
        <div class="field"><label>Login ID / Email (leave as-is to keep current)</label><input id="cpEmail" type="text" value="${esc(state.data?.user?.login_id || '')}"></div>
        <div class="field"><label>New Password (optional, min 6 chars)</label><input id="cpNew1" type="password" placeholder="Leave blank to keep current password"></div>
        <div class="field"><label>Confirm New Password</label><input id="cpNew2" type="password"></div>
      `, `<button class="btn btn-primary" onclick="App.savePassword()">Save Account Credentials</button>`);
    },
    savePassword() {
      run(async () => {
        const res = await API.updateCredentials($('#cpOld').value, $('#cpEmail').value, $('#cpNew1').value, $('#cpNew2').value);
        if (res.user) state.data.user = { ...state.data.user, ...res.user };
        closeModal(); toast('✅ Account Email & Password updated!'); render();
      });
    },
    nav(v) {
      state.view = v; $('#sidebar').classList.remove('open'); render();
      if (!loadedScopes.has(v)) syncConsole(false, v);
    },
    offerModal(id) {
      const o = id ? (state.data.offers || []).find(x => x.id === id) : null;
      openModal(o ? 'Edit Offer' : 'Add Live Offer', 'Shown on Table QR & Public Website', `
        <div class="field"><label>Offer Title</label><input id="ofT" value="${esc(o?.title||'')}" placeholder="Royal Weekend Feast"></div>
        <div class="form-row">
          <div class="field"><label>Badge</label><input id="ofB" value="${esc(o?.badge||'20% OFF')}"></div>
          <div class="field"><label>Promo Code</label><input id="ofC" value="${esc(o?.code||'SPECIAL20')}"></div>
        </div>
        <div class="field"><label>Description</label><textarea id="ofD" rows="2">${esc(o?.description||'')}</textarea></div>
        <div class="field"><label>Valid Until</label><input id="ofV" type="date" value="${esc(o?.valid_until||'')}"></div>
      `, `<button class="btn btn-primary" onclick="App.saveOffer('${id||''}')">Save Offer</button>`);
    },
    saveOffer(id) { run(async () => { await API.action('saveOffer', { id: id || undefined, title: $('#ofT').value, badge: $('#ofB').value, code: $('#ofC').value, description: $('#ofD').value, valid_until: $('#ofV').value, active: true }); closeModal(); toast('🎁 Offer saved!'); syncConsole(false, 'offers'); }); },
    toggleOffer(id, active) { run(async () => { await API.action('toggleOffer', { id, active }); syncConsole(false, 'offers'); }); },
    deleteOffer(id) { run(async () => { await API.action('deleteOffer', { id }); syncConsole(false, 'offers'); }); },
    setWebTab(t) { state.webTab = t; render(); },
    toggleWebFeatured(id, web_featured) {
      run(async () => {
        await API.action('toggleWebFeatured', { id, web_featured });
        toast(web_featured ? '★ Added to 4×4 Featured Grid' : 'Moved to 1×1 Compact List');
        syncConsole(false, 'website');
      });
    },
    publishWebsiteLive(enabled) {
      run(async () => {
        await API.action('publishWebsiteLive', { enabled });
        toast(enabled ? '🚀 Public Website is LIVE & updated!' : '⏸️ Public Website set to Offline');
        syncConsole(false, 'website');
      });
    },
    saveWebsiteConfig() {
      const wc = state.data?.config?.website_config || {};
      run(async () => {
        await API.action('saveWebsiteConfig', {
          enabled: wc.enabled !== false,
          hero_image: $('#wHero') ? $('#wHero').value : wc.hero_image,
          website_refresh_sec: $('#wRef') ? $('#wRef').value : (state.data?.config?.website_refresh_sec || 60),
          seo_description: $('#wSeo') ? $('#wSeo').value : wc.seo_description,
          phone: $('#wPhone') ? $('#wPhone').value : wc.phone,
          whatsapp: $('#wWa') ? $('#wWa').value : wc.whatsapp,
          email: $('#wEmail') ? $('#wEmail').value : wc.email,
          address: $('#wAddr') ? $('#wAddr').value : wc.address,
          map_mode: $('#wMapMode') ? $('#wMapMode').value : wc.map_mode,
          map_query: $('#wMapQ') ? $('#wMapQ').value : wc.map_query,
          map_lat: $('#wLat') ? $('#wLat').value : wc.map_lat,
          map_lng: $('#wLng') ? $('#wLng').value : wc.map_lng,
          map_embed: $('#wEmb') ? $('#wEmb').value : wc.map_embed
        });
        toast('🌐 Public Website saved & published live!'); syncConsole(false, 'website');
      });
    },
    saveOperations() {
      run(async () => {
        await API.action('saveOperations', {
          open_time: $('#opOpen').value, close_time: $('#opClose').value, enforce_hours: $('#opEnf').checked,
          dashboard_refresh_sec: $('#opDashSec').value,
          menu_check_sec: $('#opMenuSec') ? $('#opMenuSec').value : 30,
          website_refresh_sec: state.data?.config?.website_refresh_sec || 60,
          customer_theme: $('#opCustTheme').value
        });
        toast('⏱️ Timings, Smart Timers & Customer Theme saved!');
        await syncConsole(false, 'branding');
        startPollTimer();
      });
    },
    setPreviewRole(r) { state.previewRole = r; render(); },
    toggleDuty() { run(async () => { await API.action('toggleDuty', { on_duty: !state.data.user.on_duty }); toast('Shift updated'); syncConsole(true); }); },
    openDecision(id) { const o = state.data.orders.find(x => x.id === id); if (o) openChefPopup(o); },
    closeChefPopup() { $('#chefPopup').classList.remove('open'); },
    chefPopupAccept() { run(async () => { await API.action('acceptOrder', { id: state.activePopupOrderId, message: $('#cpMsg').value }); this.closeChefPopup(); toast('Order Accepted!'); syncConsole(true); }); },
    chefPopupReject() { run(async () => { await API.action('rejectOrder', { id: state.activePopupOrderId, reason: $('#cpMsg').value || 'Dish unavailable' }); this.closeChefPopup(); toast('Order Rejected & logged'); syncConsole(true); }); },
    checkItem(id, index) { run(async () => { await API.action('toggleOrderItem', { id, index }); syncConsole(true); }); },
    status(id, status) { run(async () => { await API.action('setOrderStatus', { id, status }); syncConsole(true); }); },
    resolvePing(id) { run(async () => { await API.action('resolvePing', { id }); syncConsole(true); }); },
    togglePause() { run(async () => { await API.action('toggleKitchenPause', { paused: !state.data.config.kitchen_paused }); syncConsole(true); }); },

    // Table Matrix Opt-In / Opt-Out / View Bill / Mark Cleaned
    optInModal(tid, tname) {
      openModal(`▶ Opt-In Table ${tname}`, 'Start a fresh dining session', `
        <div class="field"><label>Guest Name</label><input id="oiName" placeholder="Walk-in Guest"></div>
        <div class="field"><label>Phone (Optional)</label><input id="oiPhone" placeholder="9876543210"></div>
      `, `<button class="btn btn-primary" onclick="App.doOptIn('${tid}')">Start Session</button>`);
    },
    doOptIn(tid) { run(async () => { await API.action('tableOptIn', { table_id: tid, guest_name: $('#oiName').value, guest_phone: $('#oiPhone').value }); closeModal(); toast('Table session started!'); syncConsole(true); }); },
    viewTableBill(tid) {
      const d = state.data;
      const t = d.dining_tables.find(x => x.id === tid);
      const sess = (d.open_sessions || []).find(s => s.id === t?.active_session_id);
      const ords = d.orders.filter(o => o.session_id === sess?.id && o.status !== 'rejected');
      openModal(`🧾 Exact Table Bill — ${t?.name}`, `Guest: ${sess?.guest_name || 'Guest'}`, `
        <div style="background:var(--surface-2);border-radius:12px;padding:14px;margin-bottom:12px">
          ${ords.map(o => `<div style="margin-bottom:8px;padding-bottom:8px;border-bottom:1px dashed var(--border)">
            <b>${esc(o.order_code)}</b>
            ${(o.items||[]).map(i=>`<div style="display:flex;justify-content:space-between;font-size:12.5px"><span>${i.qty}× ${esc(i.name)}</span><b>${money(i.price*i.qty)}</b></div>`).join('')}
          </div>`).join('') || '<div class="cell-sub">No food orders yet.</div>'}
          <div style="display:flex;justify-content:space-between;font-size:13px"><span>Paid Services</span><b>${money(sess?.total_services || 0)}</b></div>
          <div style="display:flex;justify-content:space-between;font-size:18px;font-weight:900;color:var(--accent);margin-top:8px"><span>Grand Total</span><span>${money(sess?.grand_total || 0)}</span></div>
        </div>
      `, `<button class="btn btn-ghost" onclick="closeModal()">Close</button><button class="btn btn-danger" onclick="closeModal();App.optOutModal('${tid}','${esc(t?.name)}')">Opt-Out Table</button>`);
    },
    optOutModal(tid, tname) {
      openModal(`✓ Opt-Out Table ${tname}`, 'Finalize session bill & clear table', `
        <p style="font-size:13.5px;margin-bottom:12px">Choose whether to mark the table as <b>Needs Cleaning</b> or immediately <b>Cleaned & Ready to Serve</b>:</p>
      `, `
        <button class="btn btn-ghost" onclick="App.doOptOut('${tid}',false)">Opt-Out (Needs Cleaning)</button>
        <button class="btn btn-primary" onclick="App.doOptOut('${tid}',true)">✨ Opt-Out & Mark Cleaned</button>
      `);
    },
    doOptOut(tid, mark_cleaned) { run(async () => { await API.action('tableOptOut', { table_id: tid, mark_cleaned }); closeModal(); toast('Table opted out & reset!'); syncConsole(true); }); },
    markCleaned(tid) { run(async () => { await API.action('markTableReady', { table_id: tid }); toast('✨ Table marked Cleaned & Ready!'); syncConsole(true); }); },

    // Counter Order
    counterAdd(id) {
      const m = state.data.menu_items.find(x => x.id === id); if (!m) return;
      const ex = state.counterCart.find(x => x.id === id);
      if (ex) ex.qty++; else state.counterCart.push({ id: m.id, name: m.name, emoji: m.emoji, price: Number(m.price), qty: 1 });
      render();
    },
    counterQty(idx, d) { state.counterCart[idx].qty += d; if (state.counterCart[idx].qty <= 0) state.counterCart.splice(idx, 1); render(); },
    counterClear() { state.counterCart = []; render(); },
    submitCounterOrder() {
      if (!state.counterCart.length) return toast('Add at least one dish');
      run(async () => {
        await API.action('createCounterOrder', {
          table_id: $('#cntTable').value || null,
          guest_name: $('#cntName').value || 'Counter Guest',
          guest_phone: $('#cntPhone').value || '',
          notes: $('#cntNotes').value || '',
          items: state.counterCart.map(x => ({ id: x.id, qty: x.qty }))
        });
        state.counterCart = [];
        toast('🔥 Order sent to Kitchen!');
        syncConsole(true);
      });
    },

    // Reservations, Inventory, Customers, Mail
    addResModal() {
      openModal('📅 Book Table Reservation', '', `
        <div class="form-row"><div class="field"><label>Guest Name</label><input id="rN"></div><div class="field"><label>Phone</label><input id="rP"></div></div>
        <div class="form-row"><div class="field"><label>Table</label><select id="rT">${state.data.dining_tables.map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div><div class="field"><label>Party Size</label><input id="rS" type="number" value="4"></div></div>
        <div class="field"><label>Date & Time</label><input id="rTm" type="datetime-local"></div>
        <div class="field"><label>Custom Welcome Message for Table QR</label><input id="rW" placeholder="Welcome Mr. Sharma! Happy Anniversary!"></div>
      `, `<button class="btn btn-primary" onclick="App.saveRes()">Confirm Booking</button>`);
    },
    saveRes() { run(async () => { await API.action('saveReservation', { guest_name: $('#rN').value, guest_phone: $('#rP').value, table_id: $('#rT').value, party_size: $('#rS').value, reserved_for: $('#rTm').value, custom_welcome: $('#rW').value }); closeModal(); toast('Table booked!'); syncConsole(true); }); },
    resStatus(id, status) { run(async () => { await API.action('setReservationStatus', { id, status }); syncConsole(true); }); },

    addInvModal() {
      openModal('📦 Add Inventory Item', '', `
        <div class="form-row"><div class="field"><label>Item Name</label><input id="ivN" placeholder="Paneer"></div><div class="field"><label>Category</label><input id="ivC" value="Ingredients"></div></div>
        <div class="form-row"><div class="field"><label>Quantity</label><input id="ivQ" type="number" value="10"></div><div class="field"><label>Unit</label><input id="ivU" value="kg"></div></div>
        <div class="field"><label>Low-Stock Alert Threshold</label><input id="ivM" type="number" value="3"></div>
      `, `<button class="btn btn-primary" onclick="App.saveInv()">Add Item</button>`);
    },
    saveInv() { run(async () => { await API.action('saveInventory', { name: $('#ivN').value, category: $('#ivC').value, quantity: $('#ivQ').value, unit: $('#ivU').value, min_threshold: $('#ivM').value }); closeModal(); syncConsole(true); }); },
    adjInv(id, delta) { run(async () => { await API.action('adjustInventory', { id, delta }); syncConsole(true); }); },
    delInv(id) { run(async () => { await API.action('deleteInventory', { id }); syncConsole(true); }); },

    addCustModal() {
      openModal('👑 Register Customer', 'Enrolls guest into Loyalty Tiers', `
        <div class="field"><label>Full Name</label><input id="cuN"></div>
        <div class="field"><label>Phone Number</label><input id="cuP"></div>
      `, `<button class="btn btn-primary" onclick="App.saveCust()">Register</button>`);
    },
    saveCust() { run(async () => { await API.action('saveCustomer', { name: $('#cuN').value, phone: $('#cuP').value }); closeModal(); toast('Customer registered!'); syncConsole(true); }); },

    saveMailConfig() {
      run(async () => {
        await API.action('saveMailConfig', {
          enabled: $('#mEn').checked, provider: $('#mProv').value, report_day: $('#mDay').value,
          owner_email: $('#mEmail').value, endpoint_url: $('#mUrl').value, api_key: $('#mKey').value,
          include_sales: $('#mIncS').checked, include_rejections: $('#mIncR').checked, include_feedback: true
        });
        toast('Mail App settings saved!'); syncConsole(true);
      });
    },
    sendTestReport() {
      run(async () => {
        const res = await API.sendReport();
        toast(res.message || 'Weekly report generated!');
      });
    },

    // Menu, Tables, Geo, Services, Staff, Branding
    selectCat(id) { state.menuCatId = id; render(); },
    toggle86(id, available) { run(async () => { await API.action('updateStock', { id, available }); syncConsole(true); }); },
    setStockModal(id) {
      const m = state.data.menu_items.find(x => x.id === id);
      openModal('Low-Stock Countdown', m.name, `<div class="field"><label>Remaining Portions (empty = Unlimited)</label><input id="stCnt" type="number" value="${m.stock_count ?? ''}"></div>`,
        `<button class="btn btn-primary" onclick="App.saveStock('${id}')">Save</button>`);
    },
    saveStock(id) { run(async () => { await API.action('updateStock', { id, stock_count: $('#stCnt').value }); closeModal(); syncConsole(true); }); },
    async uploadAsset(input, folder, hiddenId, prevId) {
      const file = input.files?.[0]; if (!file) return;
      toast('Uploading...');
      try {
        const res = await API.uploadFile(file, folder);
        $(`#${hiddenId}`).value = res.path;
        if (prevId && $(`#${prevId}`)) $(`#${prevId}`).innerHTML = file.name.endsWith('.glb')||file.name.endsWith('.gltf') ? '🧊' : `<img src="${esc(res.path)}" style="width:100%;height:100%;object-fit:cover">`;
        toast('✅ Uploaded!');
      } catch (e) { toast(e.message); }
    },
    catModal(id) {
      const c = id ? state.data.categories.find(x => x.id === id) : null;
      openModal(c ? 'Edit Category' : 'New Category', '', `
        <div class="form-row"><div class="field"><label>Name (EN)</label><input id="cN" value="${esc(c?.name||'')}"></div><div class="field"><label>Name (2nd Lang)</label><input id="cNA" value="${esc(c?.name_alt||'')}"></div></div>
        <div class="field"><label>Emoji</label><input id="cE" value="${esc(c?.emoji||'🍽️')}" maxlength="4"></div>
      `, `<button class="btn btn-primary" onclick="App.saveCat('${id||''}')">Save</button>`);
    },
    saveCat(id) { run(async () => { await API.action('saveCategory', { id: id || undefined, name: $('#cN').value, name_alt: $('#cNA').value, emoji: $('#cE').value }); closeModal(); syncConsole(true); }); },
    deleteCat(id) { if (!confirm('Delete category?')) return; run(async () => { await API.action('deleteCategory', { id }); state.menuCatId = null; syncConsole(true); }); },
    itemModal(id) {
      const m = id ? state.data.menu_items.find(x => x.id === id) : null;
      const cats = state.data.categories;
      const vText = (m?.variants || []).map(v => `${v.name}:${v.price_delta}`).join(', ');
      const aText = (m?.addons || []).map(a => `${a.name}:${a.price}`).join(', ');
      openModal(m ? 'Edit Dish' : 'Add Dish', 'Includes Description, Photo & 3D (.glb) Upload', `
        <div class="form-row"><div class="field"><label>Dish Name (EN)</label><input id="iN" value="${esc(m?.name||'')}"></div><div class="field"><label>Dish Name (2nd Lang)</label><input id="iNA" value="${esc(m?.name_alt||'')}"></div></div>
        <div class="field"><label>Dish Description (EN)</label><textarea id="iD" rows="2" placeholder="Describe taste, ingredients, portion...">${esc(m?.description||'')}</textarea></div>
        <div class="field"><label>Dish Description (2nd Lang)</label><input id="iDA" value="${esc(m?.description_alt||'')}"></div>
        <div class="form-row"><div class="field"><label>Price</label><input id="iP" type="number" value="${m?.price??200}"></div><div class="field"><label>Prep Mins</label><input id="iPr" type="number" value="${m?.prep_mins??15}"></div></div>
        <div class="form-row">
          <div class="field"><label>Category</label><select id="iCat">${cats.map(c=>`<option value="${c.id}" ${c.id===(m?.category_id||state.menuCatId)?'selected':''}>${esc(c.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Dietary</label><select id="iDiet"><option value="veg" ${m?.dietary==='veg'?'selected':''}>Veg</option><option value="jain" ${m?.dietary==='jain'?'selected':''}>Jain</option><option value="nonveg" ${m?.dietary==='nonveg'?'selected':''}>Non-Veg</option></select></div>
        </div>
        <div class="form-row">
          <div class="field"><label>Schedule</label><select id="iSch"><option value="all" ${m?.schedule_slot==='all'?'selected':''}>All Day</option><option value="breakfast" ${m?.schedule_slot==='breakfast'?'selected':''}>Breakfast</option><option value="lunch" ${m?.schedule_slot==='lunch'?'selected':''}>Lunch</option><option value="dinner" ${m?.schedule_slot==='dinner'?'selected':''}>Dinner</option></select></div>
          <div class="field"><label>Emoji</label><input id="iEm" value="${esc(m?.emoji||'🍛')}" maxlength="4"></div>
        </div>
        <div class="field"><label>Upload Dish Photo</label><div class="upload-box"><div class="upload-preview" id="dPhPrev">${m?.photo_path?`<img src="${esc(m.photo_path)}" style="width:100%;height:100%;object-fit:cover">`:'📸'}</div><input type="file" accept="image/*" onchange="App.uploadAsset(this,'dishes','iPhoto','dPhPrev')"><input type="hidden" id="iPhoto" value="${esc(m?.photo_path||'')}"></div></div>
        <div class="field"><label>Upload 3D Dish Model (.glb / .gltf)</label><div class="upload-box"><div class="upload-preview" id="d3dPrev">${m?.model_3d_path?'🧊':'📦'}</div><input type="file" accept=".glb,.gltf" onchange="App.uploadAsset(this,'models3d','i3d','d3dPrev')"><input type="hidden" id="i3d" value="${esc(m?.model_3d_path||'')}"></div></div>
        <div class="field"><label>Variants (Format: Half:0, Full:140)</label><input id="iVar" value="${esc(vText)}"></div>
        <div class="field"><label>Paid Add-ons (Format: Extra Cheese:40, Butter:20)</label><input id="iAdd" value="${esc(aText)}"></div>
        <div class="form-row">
          <label class="opt-row"><input type="checkbox" id="iSpc" ${m?.is_spicy?'checked':''}><span>🌶️ Spicy</span></label>
          <label class="opt-row"><input type="checkbox" id="iSpec" ${m?.is_special?'checked':''}><span>⭐ Chef's Special</span></label>
        </div>
      `, `${m?`<button class="btn btn-danger" onclick="App.deleteItem('${m.id}')">Delete</button>`:''}<button class="btn btn-primary" onclick="App.saveItem('${id||''}')">Save Dish</button>`);
    },
    saveItem(id) {
      const parsePairs = (str, k2) => (str || '').split(',').map(s => s.trim()).filter(Boolean).map(p => { const [n, v] = p.split(':'); return { name: (n||'').trim(), [k2]: Number(v) || 0 }; });
      run(async () => {
        await API.action('saveItem', {
          id: id || undefined, category_id: $('#iCat').value, name: $('#iN').value, name_alt: $('#iNA').value,
          description: $('#iD').value, description_alt: $('#iDA').value, price: $('#iP').value, prep_mins: $('#iPr').value,
          dietary: $('#iDiet').value, schedule_slot: $('#iSch').value, emoji: $('#iEm').value,
          photo_path: $('#iPhoto').value, model_3d_path: $('#i3d').value,
          is_spicy: $('#iSpc').checked, is_special: $('#iSpec').checked,
          variants: parsePairs($('#iVar').value, 'price_delta'), addons: parsePairs($('#iAdd').value, 'price')
        });
        closeModal(); toast('Dish saved'); syncConsole(true);
      });
    },
    deleteItem(id) { if (!confirm('Delete dish?')) return; run(async () => { await API.action('deleteItem', { id }); closeModal(); syncConsole(true); }); },
    pickGPS() {
      if (!navigator.geolocation) return toast('GPS not supported');
      navigator.geolocation.getCurrentPosition(p => { $('#gLat').value = p.coords.latitude.toFixed(6); $('#gLng').value = p.coords.longitude.toFixed(6); toast('📍 Captured location!'); }, () => toast('GPS permission denied'), { enableHighAccuracy: true });
    },
    saveGeo() {
      const links = ($('#gLinks')?.value || '').split('\n').map(s => s.trim()).filter(Boolean).map(line => {
        const [label, url] = line.split('|').map(x => (x || '').trim());
        return url ? { emoji: url.includes('map') ? '📍' : '🌐', label: label || 'Open Link', url } : null;
      }).filter(Boolean);
      run(async () => { await API.action('saveGeo', { geo_lat: $('#gLat').value, geo_lng: $('#gLng').value, geo_radius_m: $('#gRad').value, geo_enabled: $('#gEn').checked, geo_block_title: $('#gTitle').value, geo_block_msg: $('#gMsg').value, geo_links: links }); toast('Geofence saved'); syncConsole(true); });
    },
    addTableModal() { openModal('Add Table', '', `<div class="form-row"><div class="field"><label>Table Code</label><input id="tN" placeholder="T-05"></div><div class="field"><label>Friendly Table Name</label><input id="tDN" placeholder="Window Corner"></div></div><div class="form-row"><div class="field"><label>Seats</label><input id="tS" type="number" value="4"></div><div class="field"><label>Zone</label><input id="tZ" value="AC Hall"></div></div><div class="field"><label>Custom Welcome Message (Optional)</label><input id="tW" placeholder="Welcome to VIP Lounge!"></div>`, `<button class="btn btn-primary" onclick="App.saveTable()">Add</button>`); },
    saveTable() { run(async () => { await API.action('saveTable', { name: $('#tN').value, display_name: $('#tDN').value, seats: $('#tS').value, zone: $('#tZ').value, custom_welcome: $('#tW').value }); closeModal(); syncConsole(true); }); },
    deleteTable(id) { run(async () => { await API.action('deleteTable', { id }); syncConsole(true); }); },
    addServiceModal() { openModal('Add Custom Service', '', `<div class="form-row"><div class="field"><label>Service Label</label><input id="svL" placeholder="Mineral Water Bottle"></div><div class="field"><label>Emoji</label><input id="svE" value="💧" maxlength="4"></div></div><div class="field"><label>Charge (0 = Free)</label><input id="svP" type="number" value="0" min="0"></div>`, `<button class="btn btn-primary" onclick="App.saveService()">Add</button>`); },
    saveService() { run(async () => { await API.action('saveService', { label: $('#svL').value, emoji: $('#svE').value, price: $('#svP').value }); closeModal(); syncConsole(true); }); },
    deleteService(id) { run(async () => { await API.action('deleteService', { id }); syncConsole(true); }); },
    toggleRole(key, val) { run(async () => { await API.action('toggleRole', { key, val }); syncConsole(true); }); },
    toggleChefReject(val) { run(async () => { await API.action('toggleChefReject', { val }); syncConsole(true); }); },
    addStaffModal() {
      openModal('Add Staff Account', 'Password must be at least 6 characters', `
        <div class="form-row"><div class="field"><label>Full Name</label><input id="stN"></div><div class="field"><label>Role</label><select id="stR"><option value="manager">Manager</option><option value="chef">Chef</option><option value="waiter">Waiter</option>${state.data.user.role==='superadmin'?'<option value="admin">Admin</option>':''}</select></div></div>
        <div class="form-row"><div class="field"><label>Login ID / Email</label><input id="stL"></div><div class="field"><label>Password (min 6 chars)</label><input id="stP" type="password"></div></div>
        <div class="field"><label>Assigned Zone (or "All")</label><input id="stZ" value="All"></div>
      `, `<button class="btn btn-primary" onclick="App.saveStaff()">Create</button>`);
    },
    saveStaff() { run(async () => { await API.action('addStaff', { name: $('#stN').value, role: $('#stR').value, login_id: $('#stL').value, password: $('#stP').value, assigned_zone: $('#stZ').value }); closeModal(); syncConsole(true); }); },
    deleteStaff(id) { run(async () => { await API.action('deleteStaff', { id }); syncConsole(true); }); },
    saveBranding() {
      run(async () => {
        const accent = $('#bVoice').value;
        VoiceEngine.setAccent(accent);
        await API.action('saveBranding', {
          name: $('#bName').value, shop_type: $('#bType').value, tagline: $('#bTag').value, welcome_msg: $('#bWel').value,
          logo_emoji: $('#bEmoji').value, accent_color: $('#bColor').value, logo_path: $('#bLogoPath').value,
          banner_path: $('#bBanPath').value, banner_title: $('#bBanTitle').value, voice_accent: accent,
          languages: ($('#bLangs')?.value || 'en:English').split(',').map(s=>s.trim()).filter(Boolean).map(p=>{const [c,l]=p.split(':'); return {code:(c||'en').trim(), label:(l||c||'English').trim()};}),
          currency: $('#bCur').value, show_request_bill_btn: $('#bReqBill').checked
        });
        toast('Branding & Voice saved!'); syncConsole(true);
      });
    },
    saveSubscription() { run(async () => { await API.action('saveSubscription', { subscription_active: $('#sAct').checked, subscription_expires_at: $('#sExp').value, max_staff: $('#sMS').value, max_tables: $('#sMT').value, max_menu_items: $('#sMM').value }); toast('Subscription updated'); syncConsole(true); }); },
    qrUrl(tName) { return `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=8&data=${encodeURIComponent(`${location.origin}/#customer?table=${encodeURIComponent(tName)}`)}`; },
    printQRs() { const cfg = state.data.config; $('#printSheet').innerHTML = `<div class="print-grid">${state.data.dining_tables.map(t => `<div class="qr-tent"><h2>${esc(cfg.logo_emoji)} ${esc(cfg.name)}</h2><div class="t-num">TABLE ${esc(t.name)}</div><img src="${this.qrUrl(t.name)}"><div>Scan to View Menu & Order</div></div>`).join('')}</div>`; setTimeout(() => window.print(), 250); },
    openCustomer(tName) { $('#consoleApp').style.display = 'none'; $('#customerApp').classList.remove('fullscreen-qr'); $('#custTopBar').style.display = 'flex'; $('#customerApp').classList.add('open'); CustomerApp.open(tName); },
    backToConsole() { CustomerApp.stop(); $('#customerApp').classList.remove('open'); $('#consoleApp').style.display = 'flex'; },
    toggleVoice() { VoiceEngine.toggleMute(); render(); },
    testVoice() { VoiceEngine.test(effRole()); },
    toggleThemeMenu(e) { e.stopPropagation(); $('#themeMenu')?.classList.toggle('open'); },
    applyCustomVars(vars) {
      const root = document.documentElement.style;
      const keys = ['--bg','--panel','--panel-2','--text','--accent','--accent-2'];
      if (!vars) { keys.forEach(k => root.removeProperty(k)); return; }
      Object.entries(vars).forEach(([k, v]) => { if (v) root.setProperty(k, v); });
    },
    setTheme(mode, silent = false) {
      const resolved = mode === 'auto'
        ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'midnight' : 'arctic')
        : (mode === 'custom' ? 'arctic' : mode);
      document.documentElement.setAttribute('data-theme', resolved);
      document.body.setAttribute('data-theme', resolved);
      if (mode === 'custom') {
        try {
          const saved = JSON.parse(localStorage.getItem('ros_v5_custom_theme') || 'null');
          if (saved) this.applyCustomVars(saved);
        } catch(e) {}
      } else {
        this.applyCustomVars(null);
      }
      $$('.theme-opt, .theme-chip').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
      try { localStorage.setItem('ros_v5_theme', mode); } catch(e) {}
      $('#themeMenu')?.classList.remove('open');
      if (!silent) toast('Staff Theme: ' + (mode === 'auto' ? 'Browser Auto (' + resolved + ')' : mode.charAt(0).toUpperCase() + mode.slice(1)));
    },
    openCustomThemeModal() {
      $('#themeMenu')?.classList.remove('open');
      let cur = { '--bg':'#F4F6F9', '--panel':'#FFFFFF', '--panel-2':'#F8FAFC', '--text':'#0F172A', '--accent':'#2563EB', '--accent-2':'#7C3AED' };
      try { cur = Object.assign(cur, JSON.parse(localStorage.getItem('ros_v5_custom_theme') || '{}')); } catch(e) {}
      openModal('🖌️ Custom Browser Theme (Staff B2)', 'Saved locally in your browser without affecting other devices', `
        <div class="form-row">
          <div class="field"><label>Page Background</label><input id="ctBg" type="color" value="${cur['--bg']}" style="height:40px"></div>
          <div class="field"><label>Card / Panel Background</label><input id="ctPan" type="color" value="${cur['--panel']}" style="height:40px"></div>
        </div>
        <div class="form-row">
          <div class="field"><label>Secondary Surface</label><input id="ctPan2" type="color" value="${cur['--panel-2']}" style="height:40px"></div>
          <div class="field"><label>Primary Text Color</label><input id="ctTxt" type="color" value="${cur['--text']}" style="height:40px"></div>
        </div>
        <div class="form-row">
          <div class="field"><label>Primary Accent</label><input id="ctAcc" type="color" value="${cur['--accent']}" style="height:40px"></div>
          <div class="field"><label>Secondary Accent</label><input id="ctAcc2" type="color" value="${cur['--accent-2']}" style="height:40px"></div>
        </div>
      `, `
        <button class="btn btn-ghost" onclick="App.setTheme('arctic');closeModal()">Reset to Arctic</button>
        <button class="btn btn-primary" onclick="App.saveCustomTheme()">Apply Custom Theme</button>
      `);
    },
    saveCustomTheme() {
      const vars = {
        '--bg': $('#ctBg').value,
        '--panel': $('#ctPan').value,
        '--panel-2': $('#ctPan2').value,
        '--text': $('#ctTxt').value,
        '--accent': $('#ctAcc').value,
        '--accent-2': $('#ctAcc2').value
      };
      try { localStorage.setItem('ros_v5_custom_theme', JSON.stringify(vars)); } catch(e) {}
      this.setTheme('custom');
      closeModal();
    }
  };

  document.addEventListener('click', (e) => {
    const m = $('#themeMenu');
    if (m && m.classList.contains('open') && !m.contains(e.target) && !e.target.closest('.theme-anchor')) m.classList.remove('open');
  });
  function updateClock() {
    const el = $('#liveClock'); if (!el) return;
    const now = new Date(); let h = now.getHours(), m = now.getMinutes();
    const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; m = m < 10 ? '0' + m : m;
    el.textContent = `${h}:${m} ${ap}`;
  }
  setInterval(updateClock, 1000); updateClock();
  try {
    const savedTheme = localStorage.getItem('ros_v5_theme') || 'arctic';
    window.App.setTheme(savedTheme, true);
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (localStorage.getItem('ros_v5_theme') === 'auto') window.App.setTheme('auto', true);
    });
  } catch (e) {}

  async function boot() {
    if (location.hash.startsWith('#customer')) {
      const p = new URLSearchParams(location.hash.split('?')[1] || '');
      $('#loginScreen').classList.remove('open'); $('#consoleApp').style.display = 'none'; $('#customerApp').classList.add('open');
      $('#custTopBar').style.display = 'none'; $('#customerApp').classList.add('fullscreen-qr');
      CustomerApp.open(p.get('table') || 'T-01'); return;
    }
    const sess = await API.getSession().catch(() => ({ authenticated: false }));
    if (sess.authenticated) {
      $('#loginScreen').classList.remove('open'); $('#consoleApp').style.display = 'flex';
      await syncConsole(true);

    } else showLogin();
  }
  boot();
})();
