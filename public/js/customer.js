/**
 * Restaurant OS v2 — Secured Mobile-First Customer QR App
 * Supports: Call Waiter button, + Order More Items for active tables, Server-side Geofencing & Pricing
 */
window.CustomerApp = (function() {
  const cState = {
    shopSlug: '',
    tableName: '',
    data: null,
    catId: null,
    cart: [],
    view: 'menu', // 'menu' | 'orders'
    pollTimer: null
  };

  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
  }

  function money(n) {
    const cur = cState.data?.shop?.currency || '₹';
    return cur + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }

  async function load(silent = false) {
    try {
      cState.data = await API.getPublicMenu(cState.shopSlug, cState.tableName);
      cState.shopSlug = cState.data.shop.slug;
      cState.tableName = cState.data.table?.name || '';
      document.documentElement.style.setProperty('--accent', cState.data.shop.accent_color || '#ff6b35');
      if (!silent && cState.data.active_orders.length && !cState.cart.length) {
        cState.view = 'orders';
      }
      render();
    } catch (e) {
      if (!silent) {
        document.getElementById('phoneScreen').innerHTML = `<div style="padding:32px;text-align:center"><h3>Unavailable</h3><p style="color:#666;margin-top:8px">${esc(e.message)}</p></div>`;
      }
    }
  }

  function render() {
    const d = cState.data;
    if (!d) return;
    const { shop, table, categories, menu_items, active_orders } = d;
    const screen = document.getElementById('phoneScreen');

    const activeCat = categories.find(c => c.id === cState.catId) || categories[0];
    cState.catId = activeCat?.id || null;
    const items = activeCat ? menu_items.filter(m => m.category_id === activeCat.id) : [];
    const cartCount = cState.cart.reduce((s, l) => s + l.qty, 0);
    const cartSub = cState.cart.reduce((s, l) => s + l.price * l.qty, 0);

    const hero = `
      <div class="cust-hero">
        <div class="outlet">${shop.logo_url ? `<img src="${esc(shop.logo_url)}" style="width:26px;height:26px;border-radius:6px;object-fit:cover">` : esc(shop.logo_emoji)} ${esc(shop.name)}</div>
        <div class="meta">
          Table <span class="pill">${esc(table?.name || '—')}</span>
          <button onclick="CustomerApp.ping('waiter')" style="margin-left:auto;background:rgba(255,255,255,.22);color:#fff;padding:4px 10px;border-radius:20px;font-size:11.5px;font-weight:800">🔔 Call Waiter</button>
        </div>
      </div>
    `;

    if (cState.view === 'orders' && active_orders.length) {
      const steps = ['new', 'prep', 'ready', 'served'];
      screen.innerHTML = `
        ${hero}
        <div class="cust-body" style="padding-bottom:90px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
            <b style="font-size:15px">Active Table Orders (${active_orders.length})</b>
            <button class="btn btn-primary btn-xs" onclick="CustomerApp.orderMore()">+ Order More Items</button>
          </div>
          ${active_orders.map(o => {
            const idx = Math.max(0, steps.indexOf(o.status));
            const label = o.status==='new'?'Order Received':o.status==='prep'?'Chef Preparing':o.status==='ready'?'Ready — Coming to Table':'Served';
            return `<div style="background:#fff;border:1px solid #ede5d8;border-radius:16px;padding:14px;margin-bottom:12px">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
                <b>${esc(o.order_code)}</b>
                <span style="background:var(--accent);color:#fff;padding:2px 9px;border-radius:20px;font-size:11px;font-weight:800">${label}</span>
              </div>
              ${(o.items || []).map(i => `<div style="display:flex;justify-content:space-between;font-size:12.5px;padding:2px 0;color:#5e503f"><span>${esc(i.emoji)} ${esc(i.name)} × ${i.qty}</span><b>${money(i.price * i.qty)}</b></div>`).join('')}
              <div style="display:flex;justify-content:space-between;margin-top:8px;padding-top:8px;border-top:1px dashed #ddd;font-weight:800;font-size:13.5px">
                <span>Total</span><span style="color:var(--accent)">${money(o.total)}</span>
              </div>
            </div>`;
          }).join('')}
          <div style="display:flex;gap:8px;margin-top:10px">
            <button class="btn btn-primary btn-sm" style="flex:1" onclick="CustomerApp.orderMore()">🍽️ + Order More</button>
            <button class="btn btn-ghost btn-sm" style="flex:1;background:#fff;color:#1a1208;border:1px solid #ddd" onclick="CustomerApp.ping('bill')">💳 Request Bill</button>
          </div>
        </div>
        <div class="cust-nav">
          <button onclick="CustomerApp.orderMore()"><span>🍽️</span>Menu</button>
          <button class="active"><span>🧾</span>Orders (${active_orders.length})</button>
          <button onclick="CustomerApp.ping('waiter')"><span>🔔</span>Waiter</button>
        </div>
      `;
      return;
    }

    screen.innerHTML = `
      ${hero}
      <div class="cat-scroll">
        ${categories.map(c => `<button class="cat-pill ${c.id===activeCat?.id?'active':''}" onclick="CustomerApp.selectCat('${c.id}')">${esc(c.emoji)} ${esc(c.name)}</button>`).join('')}
      </div>
      <div class="cust-body">
        ${items.map(m => {
          const inCart = cState.cart.find(l => l.id === m.id);
          return `<div class="menu-item-c" onclick="CustomerApp.add('${m.id}')">
            <div class="mi-emoji">${m.image_url ? `<img src="${esc(m.image_url)}" style="width:100%;height:100%;object-fit:cover;border-radius:12px">` : esc(m.emoji)}</div>
            <div style="flex:1;min-width:0">
              <div style="font-weight:800;font-size:14px;display:flex;align-items:center;gap:6px">
                <span class="veg-dot ${esc(m.dietary)}"></span>
                <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(m.name)}</span>
              </div>
              <div style="font-size:11.5px;color:#7a6c5d;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(m.description)}</div>
              <div style="font-weight:800;color:var(--accent);font-size:14px;margin-top:2px">${money(m.price)}</div>
            </div>
            <div class="mi-add">${inCart ? inCart.qty : '+'}</div>
          </div>`;
        }).join('') || '<div style="text-align:center;padding:30px;color:#8c7d6b">No dishes available.</div>'}
      </div>
      ${cartCount ? `<div class="cart-bar"><button class="cb-btn" onclick="CustomerApp.openCart()"><span>🛒 View Cart (${cartCount})</span><span>${money(cartSub)}</span></button></div>` : ''}
      <div class="cart-drawer" id="custCartDrawer" onclick="if(event.target===this)CustomerApp.closeCart()">
        <div class="cart-panel">
          <div style="padding:16px 20px 10px;border-bottom:1px solid #ede5d8;display:flex;justify-content:space-between;align-items:center">
            <h4 style="font-size:16px;font-weight:800">Table ${esc(table?.name)} Cart</h4>
            <button onclick="CustomerApp.closeCart()" style="font-size:20px;color:#7a6c5d">✕</button>
          </div>
          <div style="padding:10px 20px;overflow-y:auto;flex:1" id="custCartBody"></div>
          <div style="padding:14px 20px 18px;border-top:1px solid #ede5d8" id="custCartFoot"></div>
        </div>
      </div>
      <div class="cust-nav">
        <button class="active"><span>🍽️</span>Menu</button>
        <button onclick="CustomerApp.showOrders()"><span>🧾</span>Orders${active_orders.length ? ' ('+active_orders.length+')' : ''}</button>
        <button onclick="CustomerApp.ping('waiter')"><span>🔔</span>Call Waiter</button>
      </div>
    `;
  }

  function renderCart() {
    const shop = cState.data.shop;
    const sub = cState.cart.reduce((s, l) => s + l.price * l.qty, 0);
    const tax = sub * (Number(shop.tax_rate || 0) / 100);
    const total = sub + tax;
    document.getElementById('custCartBody').innerHTML = cState.cart.map((l, idx) => `
      <div style="display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid #f2ebe1">
        <span style="font-size:20px">${esc(l.emoji)}</span>
        <div style="flex:1"><b style="font-size:13px;display:block">${esc(l.name)}</b><small>${money(l.price)}</small></div>
        <button onclick="CustomerApp.qty(${idx},-1)" style="width:26px;height:26px;border-radius:8px;background:#f4ede3;font-weight:800">−</button>
        <b>${l.qty}</b>
        <button onclick="CustomerApp.qty(${idx},1)" style="width:26px;height:26px;border-radius:8px;background:#f4ede3;font-weight:800">+</button>
      </div>
    `).join('');
    document.getElementById('custCartFoot').innerHTML = `
      <div style="display:flex;justify-content:space-between;font-weight:900;font-size:16px;margin-bottom:10px"><span>Estimated Total</span><span style="color:var(--accent)">${money(total)}</span></div>
      <input id="custNotes" placeholder="Cooking notes (optional)..." style="width:100%;padding:9px;border:1px solid #ddd;border-radius:9px;margin-bottom:10px;background:#faf7f2;color:#1a1208">
      <button id="placeOrdBtn" class="btn btn-primary btn-block" onclick="CustomerApp.placeOrder()">Confirm & Send to Kitchen</button>
    `;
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

  return {
    open(slug, table) {
      cState.shopSlug = slug || '';
      cState.tableName = table || '';
      cState.view = 'menu';
      load();
      clearInterval(cState.pollTimer);
      cState.pollTimer = setInterval(() => load(true), 6000);
    },
    stop() { clearInterval(cState.pollTimer); },
    selectCat(id) { cState.catId = id; render(); },
    orderMore() { cState.view = 'menu'; render(); },
    showOrders() {
      if (!cState.data?.active_orders?.length) return window.showToast('No active orders for this table yet.');
      cState.view = 'orders'; render();
    },
    add(id) {
      const m = cState.data.menu_items.find(x => x.id === id);
      if (!m) return;
      const ex = cState.cart.find(l => l.id === id);
      if (ex) ex.qty++; else cState.cart.push({ id: m.id, name: m.name, emoji: m.emoji, price: Number(m.price), qty: 1 });
      render();
    },
    openCart() { document.getElementById('custCartDrawer')?.classList.add('open'); renderCart(); },
    closeCart() { document.getElementById('custCartDrawer')?.classList.remove('open'); },
    qty(idx, d) {
      cState.cart[idx].qty += d;
      if (cState.cart[idx].qty <= 0) cState.cart.splice(idx, 1);
      if (!cState.cart.length) { this.closeCart(); render(); } else { renderCart(); render(); }
    },
    async placeOrder() {
      const btn = document.getElementById('placeOrdBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Verifying location & sending...'; }
      try {
        const gps = cState.data.shop.geo_enabled ? await getGPS() : {};
        await API.placeCustomerOrder({
          shop_slug: cState.shopSlug,
          table_name: cState.tableName,
          items: cState.cart.map(i => ({ id: i.id, qty: i.qty })), // Only ID & Qty sent — server computes prices!
          notes: document.getElementById('custNotes')?.value || '',
          lat: gps.lat,
          lng: gps.lng
        });
        cState.cart = [];
        this.closeCart();
        cState.view = 'orders';
        window.showToast('Order sent to kitchen!');
        await load(true);
      } catch (e) {
        window.showToast(e.message);
        if (btn) { btn.disabled = false; btn.textContent = 'Confirm & Send to Kitchen'; }
      }
    },
    async ping(type) {
      try {
        await API.sendCustomerPing({ shop_slug: cState.shopSlug, table_name: cState.tableName, ping_type: type });
        window.showToast(type === 'bill' ? '💳 Bill requested!' : '🔔 Waiter called to your table!');
      } catch (e) {
        window.showToast(e.message);
      }
    }
  };
})();
