/**
 * Restaurant OS Pro v4 — Single-Tenant Dedicated Command Center
 */
(function() {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  const state = {
    data: null,
    view: 'dashboard',
    previewRole: '', // Super Admin & Admin can preview any role interface!
    menuCatId: null,
    dragData: null,
    activePopupOrderId: null,
    knownOrderIds: new Set(),
    knownReadyIds: new Set(),
    knownPingIds: new Set(),
    pollTimer: null
  };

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
  window.openModalPublic = openModal;
  window.closeModal = () => $('#modal').classList.remove('open');

  function money(n) { return (state.data?.config?.currency || '₹') + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 }); }
  function effRole() { return state.previewRole || state.data?.user?.role || 'waiter'; }
  function getRC() { return Object.assign({ chef_enabled: true, waiter_enabled: true, manager_enabled: true, chef_can_edit_menu: false }, state.data?.config?.role_config || {}); }

  function getViews(role) {
    const rc = getRC();
    if (role === 'superadmin') return [
      { id: 'subscription', label: 'Subscription & Limits', icon: 'shield' },
      { id: 'dashboard', label: 'Analytics & EOD', icon: 'chart' },
      { id: 'kitchen', label: 'Kitchen KDS', icon: 'flame' },
      { id: 'delivery', label: 'Waiter Pickup', icon: 'bell' },
      { id: 'floor', label: 'Floor & Transfer', icon: 'dashboard' },
      { id: 'menu', label: 'Menu & 3D Editor', icon: 'book' },
      { id: 'tables', label: 'Tables, Geo & QR', icon: 'grid' },
      { id: 'services', label: 'Custom Services', icon: 'star' },
      { id: 'feedback', label: 'Customer Feedback', icon: 'star' },
      { id: 'staff', label: 'Staff & Roles', icon: 'users' },
      { id: 'branding', label: 'Branding & Uploads', icon: 'settings' }
    ];
    if (role === 'admin') return [
      { id: 'dashboard', label: 'Analytics & EOD', icon: 'chart' },
      { id: 'kitchen', label: 'Kitchen KDS', icon: 'flame', merged: !rc.chef_enabled && !rc.manager_enabled ? 'Chef' : null },
      { id: 'delivery', label: 'Waiter Pickup', icon: 'bell', merged: !rc.waiter_enabled && !rc.manager_enabled ? 'Waiter' : null },
      { id: 'floor', label: 'Floor & Transfer', icon: 'dashboard', merged: !rc.manager_enabled ? 'Mgr' : null },
      { id: 'menu', label: 'Menu & 3D Editor', icon: 'book' },
      { id: 'tables', label: 'Tables, Geo & QR', icon: 'grid' },
      { id: 'services', label: 'Custom Services', icon: 'star' },
      { id: 'feedback', label: 'Customer Feedback', icon: 'star' },
      { id: 'staff', label: 'Staff & Roles', icon: 'users' },
      { id: 'branding', label: 'Branding & Uploads', icon: 'settings' }
    ];
    if (role === 'manager') return [
      { id: 'dashboard', label: 'Daily Analytics', icon: 'chart' },
      { id: 'floor', label: 'Floor & Transfer', icon: 'dashboard' },
      ...(!rc.chef_enabled ? [{ id: 'kitchen', label: 'Kitchen KDS', icon: 'flame', merged: 'Chef' }] : []),
      ...(!rc.waiter_enabled ? [{ id: 'delivery', label: 'Waiter Pickup', icon: 'bell', merged: 'Waiter' }] : []),
      { id: 'menu', label: 'Menu Editor', icon: 'book' },
      { id: 'tables', label: 'Tables & QR', icon: 'grid' },
      { id: 'services', label: 'Custom Services', icon: 'star' },
      { id: 'feedback', label: 'Feedback', icon: 'star' }
    ];
    if (role === 'chef') return [
      { id: 'kitchen', label: 'Kitchen KDS', icon: 'flame' },
      { id: 'menu', label: 'Menu & Stock', icon: 'book' }
    ];
    return [
      { id: 'delivery', label: 'Ready to Deliver', icon: 'bell' },
      { id: 'tables', label: 'Tables & POS', icon: 'grid' }
    ];
  }

  async function syncConsole(firstLoad = false) {
    try {
      const data = await API.getConsole();
      state.data = data;

      const role = effRole();
      const rc = getRC();
      const handlesChef = role === 'chef' || (!rc.chef_enabled && role === 'manager') || (!rc.chef_enabled && !rc.manager_enabled && role === 'admin');
      const handlesWaiter = role === 'waiter' || (!rc.waiter_enabled && role === 'manager') || (!rc.waiter_enabled && !rc.manager_enabled && role === 'admin');
      const myZone = data.user.assigned_zone || 'All';

      if (!firstLoad) {
        data.orders.forEach(o => {
          if (o.status === 'new' && !state.knownOrderIds.has(o.id) && handlesChef) {
            VoiceEngine.announceNewOrder(o.table_name, o.items);
            openChefPopup(o);
          }
          if (o.status === 'ready' && !state.knownReadyIds.has(o.id) && handlesWaiter) {
            if (myZone === 'All' || o.table_zone === myZone) {
              VoiceEngine.announceOrderReady(o.table_name, o.order_code);
              toast(`🛎️ Order Ready for Table ${o.table_name}!`);
            }
          }
        });
        data.service_pings.forEach(p => {
          if (!state.knownPingIds.has(p.id) && (handlesWaiter || role === 'manager' || role === 'admin')) {
            if (myZone === 'All' || p.table_zone === myZone) {
              VoiceEngine.announcePing(p.table_name, p.label);
              toast(`🔔 Table ${p.table_name}: ${p.label}`);
            }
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

  function openChefPopup(order) {
    state.activePopupOrderId = order.id;
    $('#cpTable').textContent = `TABLE ${order.table_name}`;
    $('#cpItems').innerHTML = `
      <div style="font-size:11px;color:var(--text-3);margin-bottom:6px">${esc(order.order_code)} · ${esc(order.table_zone)}</div>
      ${(order.items || []).map(i => `<div style="padding:3px 0"><b>${i.qty}×</b> ${esc(i.emoji)} ${esc(i.name)} ${i.variant?'('+esc(i.variant)+')':''} ${i.addons?.length?'['+i.addons.map(esc).join(', ')+']':''}</div>`).join('')}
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

    document.documentElement.style.setProperty('--accent', cfg.accent_color || '#ff6b35');
    $('#brandMark').innerHTML = cfg.logo_path ? `<img src="${esc(cfg.logo_path)}">` : esc(cfg.logo_emoji || '🍛');
    $('#brandName').textContent = cfg.name;
    $('#brandTag').textContent = cfg.tagline || cfg.shop_type;
    $('#roleName').textContent = user.name;
    $('#roleUser').textContent = `${user.role.toUpperCase()}${user.assigned_zone && user.assigned_zone!=='All' ? ' · ' + user.assigned_zone : ''}`;
    $('#roleIco').textContent = user.role.slice(0, 2).toUpperCase();

    // Super Admin & Admin can preview every role interface
    const canPreview = ['superadmin', 'admin'].includes(user.role);
    $('#rolePreviewWrap').style.display = canPreview ? 'block' : 'none';
    $('#rolePreviewSel').value = state.previewRole;
    if (state.previewRole) {
      $('#previewBanner').style.display = 'flex';
      $('#previewBannerTxt').textContent = `👁️ Viewing ${state.previewRole.toUpperCase()} Interface (Logged in as ${user.role.toUpperCase()})`;
    } else $('#previewBanner').style.display = 'none';

    // Subscription expiry reminder banner
    const subBan = $('#subBanner');
    if (cfg.subscription_expires_at) {
      const days = Math.ceil((new Date(cfg.subscription_expires_at).getTime() - Date.now()) / 86400000);
      if (days <= 7) {
        subBan.style.display = 'block';
        subBan.textContent = days <= 0 ? '⚠️ Subscription expired — contact Super Admin to renew.' : `⏳ Subscription renews in ${days} day(s) (${cfg.subscription_expires_at}).`;
      } else subBan.style.display = 'none';
    } else subBan.style.display = 'none';

    // Shift Duty Button
    const dutyBtn = $('#dutyBtn');
    dutyBtn.className = `duty-pill ${user.on_duty ? 'duty-on' : 'duty-off'}`;
    dutyBtn.textContent = user.on_duty ? '🟢 On Duty (Clock Out)' : '🕒 Clock In';

    // Voice Button
    const muted = VoiceEngine.isMuted();
    $('#voiceMuteBtn').className = muted ? 'v-off' : 'v-on';
    $('#voiceMuteBtn').innerHTML = muted ? '🔇 Muted' : '🔔🔊 On';

    const views = getViews(role);
    if (!views.find(v => v.id === state.view)) state.view = views[0].id;

    const newKds = d.orders.filter(o => ['new', 'prep'].includes(o.status)).length;
    const readyCnt = d.orders.filter(o => o.status === 'ready').length;

    $('#nav').innerHTML = views.map(v => {
      const cnt = v.id === 'kitchen' ? newKds : v.id === 'delivery' ? readyCnt : 0;
      return `<button class="nav-item ${v.id===state.view?'active':''}" onclick="App.nav('${v.id}')">
        <svg class="i"><use href="#i-${v.icon}"/></svg><span>${v.label}</span>
        ${v.merged ? `<span class="merged-tag">+${v.merged}</span>` : ''}
        ${cnt > 0 ? `<span class="badge-dot">${cnt}</span>` : ''}
      </button>`;
    }).join('');

    $('#pageTitle').textContent = views.find(v => v.id === state.view)?.label || 'Dashboard';
    $('#rolePill').textContent = role.toUpperCase();
    $('#pageSub').textContent = cfg.kitchen_paused ? '⏸️ Kitchen Paused' : '🟢 Live';

    $('#content').innerHTML = (RENDERERS[state.view] || RENDERERS.dashboard)();
    if (state.view === 'menu') bindDragAndDrop();
  }

  // ============ ANALYTICS & VIEWS ============
  const RENDERERS = {
    subscription() {
      const cfg = state.data.config;
      const csvTables = ['orders', 'menu_items', 'staff_users', 'dining_tables', 'customer_feedback', 'audit_logs'];
      return `
        <div class="card mb" style="border-color:var(--green)">
          <div class="card-head"><div><h3>📊 One-Click CSV Database Export</h3><div class="sub">Download any table in Excel-ready CSV format (passwords never exported)</div></div></div>
          <div class="card-body" style="display:flex;gap:8px;flex-wrap:wrap">
            ${csvTables.map(t => `<a class="btn btn-ghost btn-sm" href="${API.exportCsvUrl(t)}" download>⬇️ ${t}.csv</a>`).join('')}
          </div>
        </div>
        <div class="card">
          <div class="card-head"><div><h3>🛡️ Subscription & System Quotas (Super Admin)</h3><div class="sub">Control client access, renewal date, and maximum resource limits</div></div></div>
          <div class="card-body" style="max-width:580px">
            <div class="setting-row"><div class="txt"><b>Subscription Active</b><small>Uncheck to immediately pause restaurant access</small></div><label class="switch"><input type="checkbox" id="sAct" ${cfg.subscription_active?'checked':''}><span class="slider"></span></label></div>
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

      // Product Sales Breakdown
      const prodMap = {};
      validOrders.forEach(o => (o.items || []).forEach(i => {
        if (!prodMap[i.name]) prodMap[i.name] = { name: i.name, emoji: i.emoji || '🍽️', qty: 0, rev: 0 };
        prodMap[i.name].qty += Number(i.qty || 1);
        prodMap[i.name].rev += Number(i.price || 0) * Number(i.qty || 1);
      }));
      const topProducts = Object.values(prodMap).sort((a, b) => b.qty - a.qty).slice(0, 10);

      // Peak Hours
      const hourCounts = {};
      validOrders.forEach(o => { const h = new Date(o.created_at).getHours(); hourCounts[h] = (hourCounts[h] || 0) + 1; });
      const peakHr = Object.entries(hourCounts).sort((a, b) => b[1] - a[1])[0];

      // Staff Performance
      const chefStats = {};
      const waiterStats = {};
      d.orders.forEach(o => {
        if (o.chef_name) {
          if (!chefStats[o.chef_name]) chefStats[o.chef_name] = { cooked: 0, rejected: 0, totalMins: 0 };
          if (o.status === 'rejected') chefStats[o.chef_name].rejected++;
          if (o.prep_started_at && o.ready_at) {
            chefStats[o.chef_name].cooked++;
            chefStats[o.chef_name].totalMins += Math.max(1, Math.round((new Date(o.ready_at) - new Date(o.prep_started_at)) / 60000));
          }
        }
        if (o.waiter_name && o.ready_at && o.served_at) {
          if (!waiterStats[o.waiter_name]) waiterStats[o.waiter_name] = { delivered: 0, totalMins: 0 };
          waiterStats[o.waiter_name].delivered++;
          waiterStats[o.waiter_name].totalMins += Math.max(1, Math.round((new Date(o.served_at) - new Date(o.ready_at)) / 60000));
        }
      });

      const avgRating = d.feedback.length ? (d.feedback.reduce((s, f) => s + f.rating, 0) / d.feedback.length).toFixed(1) : '—';

      return `
        <div class="card mb" style="border-color:${cfg.kitchen_paused?'var(--red)':'var(--border)'}">
          <div class="card-head">
            <div><h3>${cfg.kitchen_paused ? '⏸️ Kitchen Orders Paused' : '🟢 Kitchen Open & Accepting QR Orders'}</h3><div class="sub">End-of-Day (EOD) Snapshot & Live Controls</div></div>
            <div class="spacer"></div>
            <button class="btn btn-sm ${cfg.kitchen_paused?'btn-primary':'btn-danger'}" onclick="App.togglePause()">${cfg.kitchen_paused ? '▶ Resume Kitchen' : '⏸️ Pause Kitchen'}</button>
            <a class="btn btn-ghost btn-sm" href="${API.exportCsvUrl('orders')}" download>⬇️ Export EOD CSV</a>
          </div>
        </div>

        <div class="grid g-kpi mb">
          <div class="stat"><div class="stat-label"><span class="dot"></span>Today Orders</div><div class="stat-val">${todayOrders.length}</div><div class="stat-foot">Value: ${money(todayRev)}</div></div>
          <div class="stat"><div class="stat-label"><span class="dot"></span>Peak Hour</div><div class="stat-val">${peakHr ? peakHr[0] + ':00' : '—'}</div><div class="stat-foot">${peakHr ? peakHr[1] + ' orders' : 'No data yet'}</div></div>
          <div class="stat"><div class="stat-label"><span class="dot"></span>Rejected Orders</div><div class="stat-val" style="color:var(--red)">${rejected.length}</div><div class="stat-foot">Tracked with Chef & reason</div></div>
          <div class="stat"><div class="stat-label"><span class="dot"></span>Avg Rating</div><div class="stat-val">⭐ ${avgRating}</div><div class="stat-foot">${d.feedback.length} guest reviews</div></div>
        </div>

        <div class="grid g-2 mb">
          <div class="card">
            <div class="card-head"><div><h3>🍽️ Product Sales Breakdown</h3><div class="sub">Exact quantity sold per dish</div></div></div>
            <div class="table-wrap"><table><thead><tr><th>Dish</th><th>Qty Sold</th><th>Sales Value</th></tr></thead><tbody>
              ${topProducts.map(p => `<tr><td><b>${esc(p.emoji)} ${esc(p.name)}</b></td><td><b>${p.qty}</b></td><td style="color:var(--accent)"><b>${money(p.rev)}</b></td></tr>`).join('') || '<tr><td colspan="3" class="cell-sub">No sales yet.</td></tr>'}
            </tbody></table></div>
          </div>

          <div class="card">
            <div class="card-head"><div><h3>❌ Order Rejection Accountability Log</h3><div class="sub">Who rejected, table, and reason sent to customer</div></div></div>
            <div class="card-body" style="max-height:300px;overflow-y:auto">
              ${rejected.length ? rejected.slice(0, 15).map(r => `<div class="setting-row">
                <div class="txt">
                  <b>${esc(r.order_code)} · Table ${esc(r.table_name)} — Rejected by <span style="color:var(--red)">${esc(r.rejected_by || r.chef_name)}</span></b>
                  <small>Reason: "${esc(r.rejected_reason)}" · ${new Date(r.created_at).toLocaleString()}</small>
                </div>
              </div>`).join('') : '<div class="cell-sub">Zero rejected orders!</div>'}
            </div>
          </div>
        </div>

        <div class="grid g-2">
          <div class="card">
            <div class="card-head"><h3>👨‍🍳 Chef Performance</h3></div>
            <div class="card-body">
              ${Object.entries(chefStats).map(([n, s]) => `<div class="setting-row"><div class="txt"><b>${esc(n)}</b><small>Avg cook: ${s.cooked ? Math.round(s.totalMins/s.cooked)+'m' : '—'}</small></div><span class="badge b-green">${s.cooked} cooked</span><span class="badge b-red">${s.rejected} rejected</span></div>`).join('') || '<div class="cell-sub">No chef activity yet.</div>'}
            </div>
          </div>
          <div class="card">
            <div class="card-head"><h3>🛎️ Waiter Performance & On-Duty Staff</h3></div>
            <div class="card-body">
              ${Object.entries(waiterStats).map(([n, s]) => `<div class="setting-row"><div class="txt"><b>${esc(n)}</b><small>Avg pickup-to-table: ${Math.round(s.totalMins/s.delivered)}m</small></div><span class="badge b-blue">${s.delivered} delivered</span></div>`).join('') || ''}
              <div style="margin-top:10px;font-size:11px;font-weight:800;color:var(--text-3);text-transform:uppercase">Currently Clocked In</div>
              ${d.staff_users.filter(u => u.on_duty).map(u => `<span class="badge b-green" style="margin:4px 4px 0 0">${esc(u.name)} (${esc(u.role)})</span>`).join('') || '<div class="cell-sub">No staff clocked in right now.</div>'}
            </div>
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
        <div class="kds-col">
          <h4>1. Incoming Orders <span class="cnt">${newO.length}</span></h4>
          ${newO.map(o => `<div class="ticket t-new">
            <div class="tk-top"><span class="tk-table">Table ${esc(o.table_name)}</span><span class="tk-time">${esc(o.order_code)}</span></div>
            <ul>${(o.items||[]).map(i => `<li><b>${i.qty}×</b> ${esc(i.emoji)} ${esc(i.name)} ${i.variant?'('+esc(i.variant)+')':''}</li>`).join('')}</ul>
            ${o.notes ? `<div class="cell-sub">📝 ${esc(o.notes)}</div>` : ''}
            <div class="tk-actions">
              <button class="btn btn-primary btn-sm btn-block" onclick="App.openDecision('${o.id}')">⚡ Accept / Reject</button>
            </div>
          </div>`).join('') || '<div class="cell-sub" style="text-align:center;padding:26px 0">Waiting for orders...</div>'}
        </div>

        <div class="kds-col">
          <h4>2. Preparing (Tap Items to Check Off) <span class="cnt">${prepO.length}</span></h4>
          ${prepO.map(o => {
            const elapsed = o.prep_started_at ? Math.floor((Date.now() - new Date(o.prep_started_at).getTime()) / 60000) : 0;
            const overdue = elapsed > (o.target_prep_mins || 15);
            return `<div class="ticket t-prep ${overdue ? 'overdue-ticket' : ''}">
              <div class="tk-top">
                <span class="tk-table">Table ${esc(o.table_name)}</span>
                <span class="badge ${overdue?'b-red':'b-amber'}">⏱ ${elapsed}m / ${o.target_prep_mins||15}m ${overdue?'OVERDUE':''}</span>
              </div>
              <div style="margin:8px 0">
                ${(o.items||[]).map((i, idx) => `<div class="check-item ${i.checked?'done':''}" onclick="App.checkItem('${o.id}',${idx})">
                  <span>${i.checked?'☑️':'⬜'}</span>
                  <span><b>${i.qty}×</b> ${esc(i.emoji)} ${esc(i.name)} ${i.variant?'('+esc(i.variant)+')':''}</span>
                </div>`).join('')}
              </div>
              <div class="tk-actions">
                <button class="btn btn-success btn-sm btn-block" onclick="App.status('${o.id}','ready')">✅ Mark Ready (Notify Waiter)</button>
              </div>
            </div>`;
          }).join('') || '<div class="cell-sub" style="text-align:center;padding:26px 0">No dishes cooking</div>'}
        </div>

        <div class="kds-col">
          <h4>3. Ready for Waiter <span class="cnt">${readyO.length}</span></h4>
          ${readyO.map(o => `<div class="ticket t-ready">
            <div class="tk-top"><span class="tk-table">Table ${esc(o.table_name)}</span><span class="badge b-green">READY</span></div>
            <ul>${(o.items||[]).map(i => `<li><b>${i.qty}×</b> ${esc(i.emoji)} ${esc(i.name)}</li>`).join('')}</ul>
            <div class="cell-sub">Zone: ${esc(o.table_zone)}</div>
          </div>`).join('') || '<div class="cell-sub" style="text-align:center;padding:26px 0">Pass is clear</div>'}
        </div>
      </div>`;
    },

    delivery() {
      const d = state.data;
      const myZone = d.user.assigned_zone || 'All';
      const ready = d.orders.filter(o => o.status === 'ready' && (myZone === 'All' || o.table_zone === myZone));
      const pings = d.service_pings.filter(p => myZone === 'All' || p.table_zone === myZone);
      return `
        ${renderPings(pings)}
        <div class="card">
          <div class="card-head"><div><h3>🛎️ Ready for Pickup & Delivery</h3><div class="sub">Assigned Zone: <b>${esc(myZone)}</b></div></div><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.openPOS()">+ Take Table Order</button></div>
          <div class="card-body">
            ${ready.length ? `<div class="grid g-2">${ready.map(o => `<div class="pickup-card">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
                <span class="pickup-table-badge">📍 TABLE ${esc(o.table_name)}</span>
                <span class="cell-sub">${esc(o.table_zone)}</span>
              </div>
              <ul style="list-style:none;margin-bottom:12px">${(o.items||[]).map(i => `<li><b>${i.qty}×</b> ${esc(i.emoji)} ${esc(i.name)} ${i.variant?'('+esc(i.variant)+')':''}</li>`).join('')}</ul>
              <button class="btn btn-primary btn-block" onclick="App.status('${o.id}','served')">✅ Delivered to Table ${esc(o.table_name)}</button>
            </div>`).join('')}</div>` : '<div class="note">No orders waiting at kitchen pass. Bell + Voice alert will fire automatically when Chef marks Ready.</div>'}
          </div>
        </div>
      `;
    },

    floor() {
      const d = state.data;
      const served = d.orders.filter(o => o.status === 'served');
      return `
        ${renderPings(d.service_pings)}
        <div class="card mb">
          <div class="card-head"><div><h3>🔄 Table Transfer & Merge</h3><div class="sub">Move all active orders from one table to another (or merge into an occupied table)</div></div></div>
          <div class="card-body">
            <div class="form-row">
              <div class="field"><label>From Table</label><select id="trFrom">${d.dining_tables.map(t=>`<option value="${t.id}">${esc(t.name)} (${esc(t.zone)})</option>`).join('')}</select></div>
              <div class="field"><label>To / Merge Into Table</label><select id="trTo">${d.dining_tables.map(t=>`<option value="${t.id}">${esc(t.name)} (${esc(t.zone)})</option>`).join('')}</select></div>
            </div>
            <button class="btn btn-primary btn-sm" onclick="App.transferTable()">Transfer / Merge Orders</button>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><div><h3>Active Served Tables</h3><div class="sub">Mark table completed once guests finish to clear the table</div></div><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.openPOS()">+ POS Order</button></div>
          <div class="card-body">
            ${served.length ? served.map(o => `<div class="setting-row">
              <div class="txt"><b>Table ${esc(o.table_name)} · ${esc(o.order_code)}</b><small>${(o.items||[]).map(i=>`${i.qty}× ${esc(i.name)}`).join(', ')}</small></div>
              <b style="color:var(--accent)">${money(o.total)}</b>
              <button class="btn btn-primary btn-sm" onclick="App.status('${o.id}','completed')">✓ Close & Free Table</button>
            </div>`).join('') : '<div class="note">No served tables open right now.</div>'}
          </div>
        </div>
      `;
    },

    menu() {
      const d = state.data;
      const cats = d.categories;
      const activeCat = cats.find(c => c.id === state.menuCatId) || cats[0];
      state.menuCatId = activeCat?.id || null;
      const items = activeCat ? d.menu_items.filter(m => m.category_id === activeCat.id) : [];
      const canFull = ['superadmin', 'admin', 'manager'].includes(effRole()) || (effRole() === 'chef' && getRC().chef_can_edit_menu);

      return `<div class="card">
        <div class="card-head">
          <div><h3>Drag-and-Drop Menu & 3D Dish Editor</h3><div class="sub">${d.menu_items.length} / ${d.config.max_menu_items} dishes · Direct Photo & 3D (.glb) Upload</div></div>
          <div class="spacer"></div>
          ${canFull ? `<button class="btn btn-primary btn-sm" onclick="App.itemModal()">+ Add Dish</button>` : `<span class="badge b-amber">Chef Stock Mode</span>`}
        </div>
        <div class="card-body"><div class="menu-grid-editor">
          <div>
            <div class="cat-list">
              ${cats.map(c => `<div class="cat-item ${c.id===activeCat?.id?'active':''}" draggable="true" data-drag="cat" data-id="${c.id}" onclick="App.selectCat('${c.id}')">
                <span>⠿</span><span>${esc(c.emoji)}</span>
                <span style="flex:1;font-weight:600;font-size:12.5px">${esc(c.name)}</span>
                ${canFull?`<button class="btn btn-xs" onclick="event.stopPropagation();App.catModal('${c.id}')">✏️</button>`:''}
              </div>`).join('')}
            </div>
            ${canFull ? `<button class="btn btn-ghost btn-sm btn-block" style="margin-top:8px" onclick="App.catModal()">+ New Category</button>` : ''}
          </div>
          <div>
            ${activeCat ? `
              <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
                <b style="flex:1">${esc(activeCat.emoji)} ${esc(activeCat.name)} ${activeCat.name_alt?'('+esc(activeCat.name_alt)+')':''}</b>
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
                  <div class="cell-sub" style="margin-bottom:8px">Stock: ${m.stock_count===null?'Unlimited':m.stock_count+' left'} · ${esc(m.schedule_slot)}</div>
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
        ${isAdmin ? `<div class="card mb"><div class="card-head"><div><h3>📍 Geofencing Setup</h3><div class="sub">Pick your restaurant's exact GPS coordinates with one click</div></div><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.pickGPS()">📍 Pick My Current Location</button></div>
        <div class="card-body">
          <div class="form-row"><div class="field"><label>Latitude</label><input id="gLat" type="number" step="0.000001" value="${cfg.geo_lat}"></div><div class="field"><label>Longitude</label><input id="gLng" type="number" step="0.000001" value="${cfg.geo_lng}"></div></div>
          <div class="form-row"><div class="field"><label>Allowed Radius (meters)</label><input id="gRad" type="number" value="${cfg.geo_radius_m}"></div><div class="setting-row" style="border:none"><div class="txt"><b>Enforce Geofencing</b></div><label class="switch"><input type="checkbox" id="gEn" ${cfg.geo_enabled?'checked':''}><span class="slider"></span></label></div></div>
          <div class="field"><label>Out-of-Area Popup Title</label><input id="gTitle" value="${esc(cfg.geo_block_title || 'You Are Outside Our Dining Area')}"></div>
          <div class="field"><label>Out-of-Area Custom Message</label><textarea id="gMsg" rows="2">${esc(cfg.geo_block_msg || 'Table ordering is only available inside the restaurant.')}</textarea></div>
          <div class="field"><label>Custom Links (One per line: Label | https://url)</label><textarea id="gLinks" rows="3" placeholder="Google Maps Location | https://maps.google.com&#10;Our Website | https://myhotel.com">${esc((cfg.geo_links || []).map(l => `${l.label} | ${l.url}`).join('\n'))}</textarea></div>
          <button class="btn btn-primary btn-sm" onclick="App.saveGeo()">Save Geofence & Popup Links</button>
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

    services() {
      const d = state.data;
      return `<div class="card">
        <div class="card-head"><div><h3>🛎️ Custom Optional Services</h3><div class="sub">Buttons displayed on the Customer App that alert Waiters immediately</div></div><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.addServiceModal()">+ Add Service Button</button></div>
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
        <div class="card-head"><div><h3>⭐ Customer Feedback (${d.feedback.length})</h3><div class="sub">Ratings & messages submitted from table QR screens</div></div><div class="spacer"></div><a class="btn btn-ghost btn-sm" href="${API.exportCsvUrl('customer_feedback')}" download>⬇️ Export CSV</a></div>
        <div class="card-body">
          ${d.feedback.map(f => `<div class="setting-row">
            <div class="txt">
              <b>Table ${esc(f.table_name)} · ${'★'.repeat(f.rating)}${'☆'.repeat(5-f.rating)} (${f.rating}/5)</b>
              <small>${esc(f.message || 'No written message')} · ${new Date(f.created_at).toLocaleString()}</small>
            </div>
          </div>`).join('') || '<div class="note">No customer feedback submitted yet.</div>'}
        </div>
      </div>`;
    },

    staff() {
      const d = state.data; const rc = getRC();
      return `
        <div class="card mb"><div class="card-head"><h3>Hierarchical Role Failover</h3></div><div class="card-body">
          <div class="setting-row"><div class="txt"><b>Chef Role</b><small>If disabled, KDS merges into Manager/Admin</small></div><label class="switch"><input type="checkbox" ${rc.chef_enabled?'checked':''} onchange="App.toggleRole('chef_enabled',this.checked)"><span class="slider"></span></label></div>
          <div class="setting-row"><div class="txt"><b>Waiter Role</b><small>If disabled, Pickup Queue merges into Manager/Admin</small></div><label class="switch"><input type="checkbox" ${rc.waiter_enabled?'checked':''} onchange="App.toggleRole('waiter_enabled',this.checked)"><span class="slider"></span></label></div>
          <div class="setting-row"><div class="txt"><b>Manager Role</b><small>If disabled, Floor & merged screens transfer to Admin</small></div><label class="switch"><input type="checkbox" ${rc.manager_enabled?'checked':''} onchange="App.toggleRole('manager_enabled',this.checked)"><span class="slider"></span></label></div>
          <div class="setting-row"><div class="txt"><b>Allow Chef Full Menu Edit</b></div><label class="switch"><input type="checkbox" ${rc.chef_can_edit_menu?'checked':''} onchange="App.toggleRole('chef_can_edit_menu',this.checked)"><span class="slider"></span></label></div>
          <div class="setting-row"><div class="txt"><b>Allow Chef to Reject Orders</b><small>Turn OFF so Chef cannot reject incoming customer orders</small></div><label class="switch"><input type="checkbox" ${d.config.chef_can_reject!==false?'checked':''} onchange="App.toggleChefReject(this.checked)"><span class="slider"></span></label></div>
        </div></div>
        <div class="card"><div class="card-head"><div><h3>Staff Accounts (${d.staff_users.length} / ${d.config.max_staff})</h3><div class="sub">Assign zones to waiters so they only hear voice alerts for their section</div></div><div class="spacer"></div><button class="btn btn-primary btn-sm" onclick="App.addStaffModal()">+ Add Staff</button></div>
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
      return `<div class="card"><div class="card-head"><h3>🎨 White-Label Branding & Media Uploads</h3></div><div class="card-body" style="max-width:600px">
        <div class="form-row"><div class="field"><label>Restaurant Name</label><input id="bName" value="${esc(cfg.name)}"></div><div class="field"><label>Shop Type</label><input id="bType" value="${esc(cfg.shop_type)}"></div></div>
        <div class="field"><label>Tagline</label><input id="bTag" value="${esc(cfg.tagline)}"></div>
        <div class="form-row">
          <div class="field"><label>Logo Emoji (Fallback)</label><input id="bEmoji" value="${esc(cfg.logo_emoji)}" maxlength="4"></div>
          <div class="field"><label>Accent Color</label><input id="bColor" type="color" value="${esc(cfg.accent_color)}" style="height:40px"></div>
        </div>
        <div class="field">
          <label>Upload Restaurant Logo (Stored in Supabase)</label>
          <div class="upload-box">
            <div class="upload-preview" id="logoPrev">${cfg.logo_path?`<img src="${esc(cfg.logo_path)}" style="width:100%;height:100%;object-fit:cover">`:'🖼️'}</div>
            <input type="file" accept="image/*" onchange="App.uploadAsset(this,'branding','bLogoPath','logoPrev')">
            <input type="hidden" id="bLogoPath" value="${esc(cfg.logo_path || '')}">
          </div>
        </div>
        <div class="field">
          <label>Upload Today's Special / Promo Banner</label>
          <div class="upload-box">
            <div class="upload-preview" id="banPrev">${cfg.banner_path?`<img src="${esc(cfg.banner_path)}" style="width:100%;height:100%;object-fit:cover">`:'🏷️'}</div>
            <input type="file" accept="image/*" onchange="App.uploadAsset(this,'branding','bBanPath','banPrev')">
            <input type="hidden" id="bBanPath" value="${esc(cfg.banner_path || '')}">
          </div>
        </div>
        <div class="form-row">
          <div class="field"><label>Banner Title</label><input id="bBanTitle" value="${esc(cfg.banner_title || '')}"></div>
          <div class="field"><label>Enabled Languages (code:Label, comma separated)</label><input id="bLangs" value="${esc((cfg.languages || [{code:'en',label:'English'},{code:'hi',label:'हिंदी'},{code:'gu',label:'ગુજરાતી'}]).map(l=>`${l.code}:${l.label}`).join(', '))}"></div>
        </div>
        <div class="form-row">
          <div class="field"><label>Currency</label><input id="bCur" value="${esc(cfg.currency || '₹')}"></div>
          <div class="setting-row" style="border:none"><div class="txt"><b>Show "Request Bill" Button</b></div><label class="switch"><input type="checkbox" id="bReqBill" ${cfg.show_request_bill_btn?'checked':''}><span class="slider"></span></label></div>
        </div>
        <button class="btn btn-primary" onclick="App.saveBranding()">Save All Branding</button>
      </div></div>`;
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
        clearInterval(state.pollTimer);
        state.pollTimer = setInterval(() => syncConsole(false), 4000);
      } catch (e) { toast(e.message); } finally { btn.disabled = false; btn.textContent = 'Sign In Securely'; }
    },
    async logout() { await API.logout(); showLogin(); },
    nav(v) { state.view = v; $('#sidebar').classList.remove('open'); render(); },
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
    transferTable() { run(async () => { await API.action('transferTable', { from_table_id: $('#trFrom').value, to_table_id: $('#trTo').value }); toast('Table transferred / merged'); syncConsole(true); }); },
    selectCat(id) { state.menuCatId = id; render(); },
    toggle86(id, available) { run(async () => { await API.action('updateStock', { id, available }); syncConsole(true); }); },
    setStockModal(id) {
      const m = state.data.menu_items.find(x => x.id === id);
      openModal('Low-Stock Countdown', m.name, `<div class="field"><label>Remaining Portions (leave empty for Unlimited)</label><input id="stCnt" type="number" value="${m.stock_count ?? ''}" placeholder="e.g. 5"></div>`,
        `<button class="btn btn-primary" onclick="App.saveStock('${id}')">Save</button>`);
    },
    saveStock(id) { run(async () => { await API.action('updateStock', { id, stock_count: $('#stCnt').value }); closeModal(); syncConsole(true); }); },
    async uploadAsset(input, folder, hiddenId, prevId) {
      const file = input.files?.[0]; if (!file) return;
      toast('Uploading to Supabase Storage...');
      try {
        const res = await API.uploadFile(file, folder);
        $(`#${hiddenId}`).value = res.path;
        if (prevId && $(`#${prevId}`)) {
          $(`#${prevId}`).innerHTML = file.name.endsWith('.glb') || file.name.endsWith('.gltf') ? '🧊' : `<img src="${esc(res.path)}" style="width:100%;height:100%;object-fit:cover">`;
        }
        toast('✅ Uploaded!');
      } catch (e) { toast(e.message); }
    },
    catModal(id) {
      const c = id ? state.data.categories.find(x => x.id === id) : null;
      openModal(c ? 'Edit Category' : 'New Category', '', `
        <div class="form-row"><div class="field"><label>Name (English)</label><input id="cN" value="${esc(c?.name||'')}"></div><div class="field"><label>Name (2nd Language)</label><input id="cNA" value="${esc(c?.name_alt||'')}"></div></div>
        <div class="field"><label>Emoji</label><input id="cE" value="${esc(c?.emoji||'🍽️')}" maxlength="4"></div>
      `, `<button class="btn btn-primary" onclick="App.saveCat('${id||''}')">Save Category</button>`);
    },
    saveCat(id) { run(async () => { await API.action('saveCategory', { id: id || undefined, name: $('#cN').value, name_alt: $('#cNA').value, emoji: $('#cE').value }); closeModal(); syncConsole(true); }); },
    deleteCat(id) { if (!confirm('Delete category and all its dishes?')) return; run(async () => { await API.action('deleteCategory', { id }); state.menuCatId = null; syncConsole(true); }); },
    itemModal(id) {
      const m = id ? state.data.menu_items.find(x => x.id === id) : null;
      const cats = state.data.categories;
      const vText = (m?.variants || []).map(v => `${v.name}:${v.price_delta}`).join(', ');
      const aText = (m?.addons || []).map(a => `${a.name}:${a.price}`).join(', ');
      openModal(m ? 'Edit Dish' : 'Add Dish', 'Direct Photo & 3D (.glb) Upload', `
        <div class="form-row"><div class="field"><label>Dish Name (EN)</label><input id="iN" value="${esc(m?.name||'')}"></div><div class="field"><label>Dish Name (2nd Lang)</label><input id="iNA" value="${esc(m?.name_alt||'')}"></div></div>
        <div class="form-row"><div class="field"><label>Description (EN)</label><input id="iD" value="${esc(m?.description||'')}"></div><div class="field"><label>Description (2nd Lang)</label><input id="iDA" value="${esc(m?.description_alt||'')}"></div></div>
        <div class="form-row"><div class="field"><label>Price</label><input id="iP" type="number" value="${m?.price??200}"></div><div class="field"><label>Prep Mins</label><input id="iPr" type="number" value="${m?.prep_mins??15}"></div></div>
        <div class="form-row">
          <div class="field"><label>Category</label><select id="iCat">${cats.map(c=>`<option value="${c.id}" ${c.id===(m?.category_id||state.menuCatId)?'selected':''}>${esc(c.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Dietary</label><select id="iDiet"><option value="veg" ${m?.dietary==='veg'?'selected':''}>Veg</option><option value="jain" ${m?.dietary==='jain'?'selected':''}>Jain</option><option value="nonveg" ${m?.dietary==='nonveg'?'selected':''}>Non-Veg</option></select></div>
        </div>
        <div class="form-row">
          <div class="field"><label>Schedule</label><select id="iSch"><option value="all" ${m?.schedule_slot==='all'?'selected':''}>All Day</option><option value="breakfast" ${m?.schedule_slot==='breakfast'?'selected':''}>Breakfast</option><option value="lunch" ${m?.schedule_slot==='lunch'?'selected':''}>Lunch</option><option value="dinner" ${m?.schedule_slot==='dinner'?'selected':''}>Dinner</option></select></div>
          <div class="field"><label>Emoji</label><input id="iEm" value="${esc(m?.emoji||'🍛')}" maxlength="4"></div>
        </div>
        <div class="field"><label>Upload Dish Photo (No URL)</label><div class="upload-box"><div class="upload-preview" id="dPhPrev">${m?.photo_path?`<img src="${esc(m.photo_path)}" style="width:100%;height:100%;object-fit:cover">`:'📸'}</div><input type="file" accept="image/*" onchange="App.uploadAsset(this,'dishes','iPhoto','dPhPrev')"><input type="hidden" id="iPhoto" value="${esc(m?.photo_path||'')}"></div></div>
        <div class="field"><label>Upload 3D Dish Model (.glb / .gltf — Optional)</label><div class="upload-box"><div class="upload-preview" id="d3dPrev">${m?.model_3d_path?'🧊':'📦'}</div><input type="file" accept=".glb,.gltf" onchange="App.uploadAsset(this,'models3d','i3d','d3dPrev')"><input type="hidden" id="i3d" value="${esc(m?.model_3d_path||'')}"></div></div>
        <div class="field"><label>Variants (Format: Half:0, Full:140)</label><input id="iVar" value="${esc(vText)}" placeholder="Half:0, Full:140"></div>
        <div class="field"><label>Paid Add-ons (Format: Extra Cheese:40, Butter:20)</label><input id="iAdd" value="${esc(aText)}" placeholder="Extra Cheese:40, Butter:20"></div>
        <div class="form-row">
          <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="iSpc" ${m?.is_spicy?'checked':''}> 🌶️ Spicy</label>
          <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="iSpec" ${m?.is_special?'checked':''}> ⭐ Chef's Special</label>
        </div>
      `, `${m?`<button class="btn btn-danger" onclick="App.deleteItem('${m.id}')">Delete</button>`:''}
          <button class="btn btn-primary" onclick="App.saveItem('${id||''}')">Save Dish</button>`);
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
      navigator.geolocation.getCurrentPosition(p => {
        $('#gLat').value = p.coords.latitude.toFixed(6);
        $('#gLng').value = p.coords.longitude.toFixed(6);
        toast('📍 Captured your current location!');
      }, () => toast('GPS permission denied'), { enableHighAccuracy: true });
    },
    saveGeo() {
      const links = ($('#gLinks')?.value || '').split('\n').map(s => s.trim()).filter(Boolean).map(line => {
        const [label, url] = line.split('|').map(x => (x || '').trim());
        return url ? { emoji: url.includes('map') ? '📍' : '🌐', label: label || 'Open Link', url } : null;
      }).filter(Boolean);
      run(async () => { await API.action('saveGeo', { geo_lat: $('#gLat').value, geo_lng: $('#gLng').value, geo_radius_m: $('#gRad').value, geo_enabled: $('#gEn').checked, geo_block_title: $('#gTitle').value, geo_block_msg: $('#gMsg').value, geo_links: links }); toast('Geofence & popup saved'); syncConsole(true); });
    },
    addTableModal() { openModal('Add Table', '', `<div class="form-row"><div class="field"><label>Table Code</label><input id="tN" placeholder="T-05"></div><div class="field"><label>Friendly Table Name</label><input id="tDN" placeholder="Window Corner / Family Booth"></div></div><div class="form-row"><div class="field"><label>Seats</label><input id="tS" type="number" value="4"></div><div class="field"><label>Zone</label><input id="tZ" value="AC Hall"></div></div>`, `<button class="btn btn-primary" onclick="App.saveTable()">Add</button>`); },
    saveTable() { run(async () => { await API.action('saveTable', { name: $('#tN').value, display_name: $('#tDN').value, seats: $('#tS').value, zone: $('#tZ').value }); closeModal(); syncConsole(true); }); },
    deleteTable(id) { run(async () => { await API.action('deleteTable', { id }); syncConsole(true); }); },
    addServiceModal() { openModal('Add Custom Service Button', '', `<div class="form-row"><div class="field"><label>Service Label</label><input id="svL" placeholder="Mineral Water Bottle"></div><div class="field"><label>Emoji</label><input id="svE" value="💧" maxlength="4"></div></div><div class="field"><label>Charge / Price (0 = Free)</label><input id="svP" type="number" value="0" min="0"></div>`, `<button class="btn btn-primary" onclick="App.saveService()">Add Service</button>`); },
    saveService() { run(async () => { await API.action('saveService', { label: $('#svL').value, emoji: $('#svE').value, price: $('#svP').value }); closeModal(); syncConsole(true); }); },
    deleteService(id) { run(async () => { await API.action('deleteService', { id }); syncConsole(true); }); },
    toggleRole(key, val) { run(async () => { await API.action('toggleRole', { key, val }); syncConsole(true); }); },
    toggleChefReject(val) { run(async () => { await API.action('toggleChefReject', { val }); toast(val ? 'Chef can reject orders' : 'Chef rejection disabled'); syncConsole(true); }); },
    addStaffModal() {
      openModal('Add Staff Account', '', `
        <div class="form-row"><div class="field"><label>Full Name</label><input id="stN"></div><div class="field"><label>Role</label><select id="stR"><option value="manager">Manager</option><option value="chef">Chef</option><option value="waiter">Waiter</option>${state.data.user.role==='superadmin'?'<option value="admin">Admin</option>':''}</select></div></div>
        <div class="form-row"><div class="field"><label>Login ID / Email</label><input id="stL"></div><div class="field"><label>Password</label><input id="stP" type="password"></div></div>
        <div class="field"><label>Assigned Zone (for Waiters, or "All")</label><input id="stZ" value="All"></div>
      `, `<button class="btn btn-primary" onclick="App.saveStaff()">Create</button>`);
    },
    saveStaff() { run(async () => { await API.action('addStaff', { name: $('#stN').value, role: $('#stR').value, login_id: $('#stL').value, password: $('#stP').value, assigned_zone: $('#stZ').value }); closeModal(); syncConsole(true); }); },
    deleteStaff(id) { run(async () => { await API.action('deleteStaff', { id }); syncConsole(true); }); },
    saveBranding() { run(async () => { await API.action('saveBranding', { name: $('#bName').value, shop_type: $('#bType').value, tagline: $('#bTag').value, logo_emoji: $('#bEmoji').value, accent_color: $('#bColor').value, logo_path: $('#bLogoPath').value, banner_path: $('#bBanPath').value, banner_title: $('#bBanTitle').value, languages: ($('#bLangs')?.value || 'en:English').split(',').map(s=>s.trim()).filter(Boolean).map(p=>{const [c,l]=p.split(':'); return {code:(c||'en').trim(), label:(l||c||'English').trim()};}), currency: $('#bCur').value, show_request_bill_btn: $('#bReqBill').checked }); toast('Branding saved'); syncConsole(true); }); },
    saveSubscription() { run(async () => { await API.action('saveSubscription', { subscription_active: $('#sAct').checked, subscription_expires_at: $('#sExp').value, max_staff: $('#sMS').value, max_tables: $('#sMT').value, max_menu_items: $('#sMM').value }); toast('Subscription updated'); syncConsole(true); }); },
    openPOS() {
      const d = state.data; const items = d.menu_items.filter(m => m.available); let cart = [];
      openModal('New POS Order', '', `<div class="field"><label>Table</label><select id="pT">${d.dining_tables.map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">${items.map(m=>`<button class="btn btn-ghost btn-xs" onclick="window._pAdd('${m.id}')">${esc(m.emoji)} ${esc(m.name)}</button>`).join('')}</div>
        <div id="pC" class="cell-sub">Tap dishes to add</div>`, `<button class="btn btn-primary" onclick="window._pSend()">Send to Kitchen</button>`);
      window._pAdd = (id) => { const ex = cart.find(x=>x.id===id); if(ex) ex.qty++; else cart.push({id, qty:1}); $('#pC').textContent = `${cart.reduce((s,x)=>s+x.qty,0)} items selected`; };
      window._pSend = () => run(async () => { if (!cart.length) return; await API.action('createPosOrder', { table_id: $('#pT').value, items: cart }); closeModal(); toast('Sent to Kitchen!'); syncConsole(true); });
    },
    qrUrl(tName) { return `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=8&data=${encodeURIComponent(`${location.origin}/#customer?table=${encodeURIComponent(tName)}`)}`; },
    printQRs() { const cfg = state.data.config; $('#printSheet').innerHTML = `<div class="print-grid">${state.data.dining_tables.map(t => `<div class="qr-tent"><h2>${esc(cfg.logo_emoji)} ${esc(cfg.name)}</h2><div class="t-num">TABLE ${esc(t.name)}</div><img src="${this.qrUrl(t.name)}"><div>Scan to View Menu & Order</div></div>`).join('')}</div>`; setTimeout(() => window.print(), 250); },
    openCustomer(tName) { $('#consoleApp').style.display = 'none'; $('#customerApp').classList.remove('fullscreen-qr'); $('#custTopBar').style.display = 'flex'; $('#customerApp').classList.add('open'); CustomerApp.open(tName); },
    backToConsole() { CustomerApp.stop(); $('#customerApp').classList.remove('open'); $('#consoleApp').style.display = 'flex'; },
    toggleVoice() { VoiceEngine.toggleMute(); render(); },
    testVoice() { VoiceEngine.test(effRole()); },
    toggleTheme() { const h = document.documentElement; h.dataset.theme = h.dataset.theme === 'dark' ? 'light' : 'dark'; }
  };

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
      state.pollTimer = setInterval(() => syncConsole(false), 4000);
    } else showLogin();
  }
  boot();
})();
