/* CBD shop: live catalogue from /api/shop-catalogue, basket (kept in this browser), checkout via /api/shop-checkout. */
(function () {
  var grid = document.getElementById('shopGrid');
  if (!grid) return;
  var filters = document.getElementById('shopFilters');
  var btn = document.getElementById('basketBtn');
  var dlg = document.getElementById('basket');
  var KEY = 'po_cbd_basket_v1';
  var state = { items: [], byKey: {}, delivery: { pence: 399, freeOverPence: 6000 }, checkoutReady: false, shelf: 'all', basket: load() };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function gbp(p) { return '£' + (p / 100).toFixed(2); }
  function load() { try { var b = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(b) ? b : []; } catch (e) { return []; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state.basket)); } catch (e) {} }
  function titleCase(s) { return /[a-z]/.test(s) ? s : s.toLowerCase().replace(/\b([a-z])/g, function (m) { return m.toUpperCase(); }).replace(/\bCbd\b/g, 'CBD').replace(/\bOg\b/g, 'OG'); }

  function variantOf(line) { var it = state.byKey[line.key]; if (!it) return null; for (var i = 0; i < it.variants.length; i++) if (it.variants[i].id === line.variantId) return { item: it, variant: it.variants[i] }; return null; }
  function lines() { return state.basket.map(function (l) { var f = variantOf(l); return f ? { l: l, item: f.item, variant: f.variant } : null; }).filter(Boolean); }
  function totals() {
    var sub = lines().reduce(function (s, x) { return s + x.variant.pricePence * x.l.qty; }, 0);
    var del = sub === 0 || sub >= state.delivery.freeOverPence ? 0 : state.delivery.pence;
    return { sub: sub, del: del, total: sub + del, count: lines().reduce(function (s, x) { return s + x.l.qty; }, 0) };
  }

  function renderFilters() {
    var counts = {};
    state.items.forEach(function (i) { counts[i.shelf] = (counts[i.shelf] || 0) + 1; });
    var shelves = Object.keys(counts);
    filters.innerHTML = ['all'].concat(shelves).map(function (s) {
      var n = s === 'all' ? state.items.length : counts[s];
      return '<button type="button" class="shop-chip" data-shelf="' + esc(s) + '" aria-pressed="' + (state.shelf === s) + '">' + (s === 'all' ? 'All' : esc(s)) + '<span class="n">' + n + '</span></button>';
    }).join('');
  }

  function card(it) {
    var v0 = it.variants[0];
    var multi = it.variants.length > 1;
    return '<article class="sp" data-key="' + esc(it.key) + '">'
      + (it.image ? '<div class="spimg"><img loading="lazy" src="' + esc(it.image) + '" alt="' + esc(titleCase(it.title)) + '"></div>' : '')
      + '<div class="spb"><span class="spbrand">' + esc(it.brand) + ' · ' + esc(it.shelf) + '</span>'
      + '<h3>' + esc(titleCase(it.title)) + '</h3>'
      + (it.blurb ? '<p class="spdesc">' + esc(it.blurb) + '</p>' : '')
      + (multi ? '<label class="sr-only" for="v-' + esc(it.key) + '">Option for ' + esc(it.title) + '</label><select id="v-' + esc(it.key) + '" data-variant>' + it.variants.map(function (v) { return '<option value="' + esc(v.id) + '">' + esc(v.title) + ' – ' + gbp(v.pricePence) + '</option>'; }).join('') + '</select>' : '')
      + '<div class="sprow"><span class="spprice" data-price>' + gbp(v0.pricePence) + '</span>'
      + '<button type="button" class="add" data-add>Add to basket</button></div>'
      + '</div></article>';
  }

  function renderGrid() {
    var shown = state.items.filter(function (i) { return state.shelf === 'all' || i.shelf === state.shelf; });
    grid.innerHTML = shown.length ? shown.map(card).join('') : '<p class="shop-msg">Nothing in stock in this section right now.</p>';
  }

  function renderBasket() {
    var t = totals();
    btn.classList.toggle('show', t.count > 0);
    btn.innerHTML = 'Basket · ' + t.count + ' · ' + gbp(t.total);
    btn.setAttribute('aria-label', 'Open basket, ' + t.count + ' item' + (t.count === 1 ? '' : 's') + ', ' + gbp(t.total));
    var list = dlg.querySelector('.bkl');
    var ls = lines();
    list.innerHTML = ls.length ? ls.map(function (x, i) {
      return '<li>' + (x.item.image ? '<img src="' + esc(x.item.image) + '" alt="">' : '')
        + '<div class="bkn">' + esc(titleCase(x.item.title)) + (x.variant.title ? '<div class="bkv">' + esc(x.variant.title) + '</div>' : '')
        + '<div class="qty"><button type="button" data-dec="' + i + '" aria-label="One fewer ' + esc(x.item.title) + '">−</button><span>' + x.l.qty + '</span><button type="button" data-inc="' + i + '" aria-label="One more ' + esc(x.item.title) + '">+</button></div></div>'
        + '<div class="bkp">' + gbp(x.variant.pricePence * x.l.qty) + '</div></li>';
    }).join('') : '<li class="empty">Your basket is empty.</li>';
    dlg.querySelector('[data-sub]').textContent = gbp(t.sub);
    dlg.querySelector('[data-del]').textContent = t.sub === 0 ? '—' : (t.del ? gbp(t.del) : 'Free');
    dlg.querySelector('[data-total]').textContent = gbp(t.total);
    var go = dlg.querySelector('.go');
    go.disabled = !ls.length || !state.checkoutReady;
    go.textContent = state.checkoutReady ? 'Checkout · ' + gbp(t.total) : 'Card payments opening soon';
    dlg.querySelector('[data-free]').textContent = t.sub > 0 && t.del ? 'Free delivery over ' + gbp(state.delivery.freeOverPence) + '.' : '';
  }

  function add(key, variantId) {
    var found = null;
    state.basket.forEach(function (l) { if (l.key === key && l.variantId === variantId) found = l; });
    if (found) found.qty = Math.min(20, found.qty + 1); else state.basket.push({ key: key, variantId: variantId, qty: 1 });
    save(); renderBasket();
  }

  grid.addEventListener('change', function (e) {
    if (!e.target.matches('[data-variant]')) return;
    var card = e.target.closest('.sp'); var it = state.byKey[card.dataset.key];
    var v = it.variants.filter(function (x) { return x.id === e.target.value; })[0];
    if (v) card.querySelector('[data-price]').textContent = gbp(v.pricePence);
  });
  grid.addEventListener('click', function (e) {
    var b = e.target.closest('[data-add]'); if (!b) return;
    var card = b.closest('.sp'); var it = state.byKey[card.dataset.key];
    var sel = card.querySelector('[data-variant]');
    add(it.key, sel ? sel.value : it.variants[0].id);
    b.textContent = 'Added ✓'; b.classList.add('added');
    setTimeout(function () { b.textContent = 'Add to basket'; b.classList.remove('added'); }, 1400);
  });
  filters.addEventListener('click', function (e) {
    var c = e.target.closest('[data-shelf]'); if (!c) return;
    state.shelf = c.dataset.shelf; renderFilters(); renderGrid();
  });
  btn.addEventListener('click', function () { renderBasket(); dlg.showModal(); });
  dlg.addEventListener('click', function (e) {
    if (e.target === dlg || e.target.closest('.x')) { dlg.close(); return; }
    var inc = e.target.closest('[data-inc]'), dec = e.target.closest('[data-dec]');
    if (inc || dec) {
      var ls = lines(); var x = ls[Number((inc || dec).dataset[inc ? 'inc' : 'dec'])]; if (!x) return;
      x.l.qty += inc ? 1 : -1;
      if (x.l.qty > 20) x.l.qty = 20;
      if (x.l.qty <= 0) state.basket = state.basket.filter(function (l) { return l !== x.l; });
      save(); renderBasket();
    }
  });
  dlg.querySelector('form').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = dlg.querySelector('.err'); err.textContent = '';
    if (!dlg.querySelector('#over18').checked) { err.textContent = "Please confirm you're 18 or over."; return; }
    var go = dlg.querySelector('.go'); go.disabled = true; go.textContent = 'Opening secure payment…';
    fetch('/api/shop-checkout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ over18: true, lines: lines().map(function (x) { return { key: x.l.key, variantId: x.l.variantId, qty: x.l.qty }; }) }) })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (res) { if (res.ok && res.d.url) { location.href = res.d.url; return; } err.textContent = (res.d && res.d.error) || 'Something went wrong. Please try again.'; renderBasket(); })
      .catch(function () { err.textContent = 'Connection problem. Please try again.'; renderBasket(); });
  });

  fetch('/api/shop-catalogue', { headers: { accept: 'application/json' } })
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (d) {
      state.items = d.items || [];
      state.items.forEach(function (i) { state.byKey[i.key] = i; });
      state.delivery = d.delivery || state.delivery;
      state.checkoutReady = !!d.checkoutReady;
      // Drop basket lines that are no longer on sale.
      state.basket = state.basket.filter(function (l) { return !!variantOf(l); }); save();
      if (!state.items.length) { grid.innerHTML = '<p class="shop-msg">The shop is restocking. Please check back shortly.</p>'; return; }
      renderFilters(); renderGrid(); renderBasket();
    })
    .catch(function () { grid.innerHTML = '<p class="shop-msg">The shop couldn’t load right now. Please refresh in a moment.</p>'; });

})();
