/* CBD page: one version for the UK (online shop) and one for the US (ranges ordered through us).
   Region comes from the visitor's choice if they made one, otherwise /api/region (their country), otherwise their clock's time zone. */
(function () {
  var KEY = 'po_cbd_region_v1';
  var region = null, shopLoaded = false, usLoaded = false;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function saved() { try { var v = localStorage.getItem(KEY); return v === 'uk' || v === 'us' ? v : null; } catch (e) { return null; } }
  function guess() { try { return /^(America\/|US\/|Pacific\/Honolulu)/.test(Intl.DateTimeFormat().resolvedOptions().timeZone || '') ? 'us' : 'uk'; } catch (e) { return 'uk'; } }

  function show(r, remember) {
    region = r === 'us' ? 'us' : 'uk';
    if (remember) { try { localStorage.setItem(KEY, region); } catch (e) {} }
    document.documentElement.setAttribute('data-cbd-region', region);
    [].forEach.call(document.querySelectorAll('[data-region]'), function (el) { el.hidden = el.getAttribute('data-region') !== region; });
    [].forEach.call(document.querySelectorAll('[data-set-region]'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-set-region') === region)); });
    if (region === 'uk' && !shopLoaded) { shopLoaded = true; var s = document.createElement('script'); s.src = '/assets/shop.js'; document.body.appendChild(s); }
    if (region === 'us' && !usLoaded) { usLoaded = true; loadUS(); }
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-set-region]');
    if (b) show(b.getAttribute('data-set-region'), true);
  });

  /* ---------------- US range: live from the brands' own stores, ordered by enquiry ---------------- */
  var STORES = [
    { domain: 'naturesroot.com', brand: "Nature's Root", blurb: 'Organic hemp and CBD body care: tinctures and elixirs, balms and lotions, gummies and pet CBD.' },
    { domain: 'betteraromatherapy.com', brand: 'Better Aromatherapy', blurb: 'Terpene wellness: nasal stick inhalers, roll-ons, diffuser oils and terpene honey.' }
  ];
  var usItems = {};

  function tagArr(p) { var t = Array.isArray(p.tags) ? p.tags : String(p.tags || '').split(','); return t.map(function (x) { return String(x).toLowerCase().trim(); }).filter(Boolean); }
  function hay(p) { return ((p.title || '') + ' ' + (p.product_type || '') + ' ' + tagArr(p).join(' ')).toLowerCase(); }
  function isService(p) { return /consult|class|workshop|service|appointment|gift card|e-?gift|shipping|insurance|donation|membership|subscription/.test(hay(p)); }
  // Trade-only listings are left off this page; trade buyers use the partner form.
  function isWholesale(p) {
    var tags = tagArr(p);
    if (tags.indexOf('wholesale-hide') > -1) return false;
    if (tags.some(function (t) { return /^(wholesale-show|wholesale|trade|ws)$/.test(t); })) return true;
    if (/^wh\b/i.test((p.title || '').trim())) return true;
    return /case pack|case of/.test(((p.title || '') + ' ' + (p.product_type || '')).toLowerCase());
  }
  var EXCLUDE = ['dna test'];
  function cleanType(p) {
    var raw = (p.product_type || '').trim(); if (!raw) return '';
    var t = raw.replace(/\b(WH|B2C|WS)\b/gi, '').replace(/\s{2,}/g, ' ').trim();
    if (!t || t.length > 28 || /[_\/|]|\d{3,}/.test(t)) return '';
    if (/^(ws|wholesale|default|other|misc|uncategori[sz]ed|product|products|all|general|none)$/i.test(t)) return '';
    return t;
  }
  function strip(html) { var d = document.createElement('div'); d.innerHTML = html || ''; var t = (d.textContent || '').replace(/\s+/g, ' ').trim(); return t.length > 150 ? t.slice(0, 147).trim() + '…' : t; }
  function price(p) {
    var ps = (p.variants || []).map(function (v) { return parseFloat(v.price); }).filter(function (n) { return !isNaN(n) && n > 0; });
    if (!ps.length) return '';
    var mn = Math.min.apply(null, ps), mx = Math.max.apply(null, ps);
    return mn === mx ? '$' + mn.toFixed(2) : 'From $' + mn.toFixed(2);
  }
  function inStock(p) { var v = p.variants || []; return !v.length || v.some(function (x) { return x.available !== false; }); }

  function card(store, p) {
    var id = store.domain + ':' + p.handle, title = String(p.title || '').trim(), pr = price(p), type = cleanType(p), desc = strip(p.body_html);
    var img = p.images && p.images[0] && p.images[0].src ? p.images[0].src : '';
    usItems[id] = { title: title, brand: store.brand, price: pr };
    return '<article class="sp">'
      + (img ? '<div class="spimg"><img loading="lazy" src="' + esc(img) + '" alt="' + esc(title) + '"></div>' : '')
      + '<div class="spb"><span class="spbrand">' + esc(store.brand) + (type ? ' · ' + esc(type) : '') + '</span>'
      + '<h3>' + esc(title) + '</h3>'
      + (desc ? '<p class="spdesc">' + esc(desc) + '</p>' : '')
      + '<div class="sprow"><span class="spprice">' + esc(pr) + '</span>'
      + '<button type="button" class="add" data-enquire="' + esc(id) + '">Ask to buy</button></div>'
      + '</div></article>';
  }

  function fetchStore(store) {
    var all = [];
    function page(n) {
      return fetch('https://' + store.domain + '/products.json?limit=250&page=' + n, { headers: { Accept: 'application/json' } })
        .then(function (r) { if (!r.ok) throw 0; return r.json(); })
        .then(function (d) { var l = d.products || []; all = all.concat(l); return l.length === 250 && n < 5 ? page(n + 1) : all; });
    }
    return page(1);
  }

  function loadUS() {
    var box = document.getElementById('usCatalog');
    Promise.all(STORES.map(function (s) { return fetchStore(s).then(function (list) { return { store: s, list: list }; }, function () { return { store: s, list: [] }; }); }))
      .then(function (res) {
        var html = '';
        res.forEach(function (r) {
          var list = r.list.filter(function (p) {
            return !isService(p) && !isWholesale(p) && EXCLUDE.indexOf((p.title || '').trim().toLowerCase()) < 0 && inStock(p) && price(p);
          }).sort(function (a, b) { var ta = cleanType(a) ? 0 : 1, tb = cleanType(b) ? 0 : 1; return ta - tb || String(a.title).localeCompare(String(b.title)); });
          if (!list.length) return;
          html += '<div class="us-brand"><h3>' + esc(r.store.brand) + '</h3><p class="ub">' + esc(r.store.blurb) + '</p>'
            + '<div class="shop-grid">' + list.map(function (p) { return card(r.store, p); }).join('') + '</div></div>';
        });
        box.innerHTML = html || '<p class="shop-msg">The range couldn’t load right now. Email <a href="mailto:oliver@primeorigins.org" style="color:var(--gold-bright)">oliver@primeorigins.org</a> and we’ll send you what’s available.</p>';
      });
  }

  /* ---------------- Ask to buy ---------------- */
  var dlg = document.getElementById('enq'), form = document.getElementById('enqForm'), note = document.getElementById('enqNote');
  var noteDefault = note.textContent;
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-enquire]'); if (!b) return;
    var it = usItems[b.getAttribute('data-enquire')]; if (!it) return;
    form.product.value = it.title; form.brand.value = it.brand; form.listed_price.value = it.price;
    dlg.querySelector('[data-enq-product]').textContent = it.title + ' · ' + it.brand;
    note.textContent = noteDefault; note.style.color = '';
    var sb = form.querySelector('button[type="submit"]'); sb.disabled = false; sb.hidden = false;
    dlg.showModal();
  });
  dlg.addEventListener('click', function (e) { if (e.target === dlg || e.target.closest('.x')) dlg.close(); });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var sb = form.querySelector('button[type="submit"]'); sb.disabled = true;
    note.textContent = 'Sending…'; note.style.color = '';
    fetch(form.action, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } })
      .then(function (r) { if (!r.ok) throw 0; })
      .then(function () {
        note.textContent = 'Thank you. Your enquiry is with us and we’ll reply by email.'; note.style.color = '#F2C566';
        sb.hidden = true; form.message.value = '';
      })
      .catch(function () {
        sb.disabled = false; note.style.color = '#F2C566';
        note.innerHTML = 'That didn’t send. Please try again, or email <a href="mailto:oliver@primeorigins.org">oliver@primeorigins.org</a>.';
      });
  });
  /* ---------------- Start ---------------- */
  var q = (/[?&]region=(uk|us)\b/i.exec(location.search) || [])[1];
  if (q) show(q.toLowerCase(), true);
  else if (saved()) show(saved(), false);
  else {
    var done = false;
    var timer = setTimeout(function () { if (!done) { done = true; show(guess(), false); } }, 2000);
    fetch('/api/region', { headers: { accept: 'application/json' } })
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (d) { if (done) return; done = true; clearTimeout(timer); show(d.region, false); })
      .catch(function () { if (done) return; done = true; clearTimeout(timer); show(guess(), false); });
  }
})();
