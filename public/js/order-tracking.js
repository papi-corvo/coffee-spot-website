/* Coffee Spot â€” order tracking (v2)
 * Cart-adjacent "Track order" button + a live three-stage status modal.
 * No order code to type: the last order placed on this device is remembered
 * when checkout POSTs to /api/orders, then its status is fetched from
 * /api/orders/track/:code and polled while the modal is open.
 */
(function () {
  'use strict';

  if (window.__csTrackingLoaded) return;
  window.__csTrackingLoaded = true;

  var API = '/api/orders';
  var STORAGE_KEY = 'cs_track_order';
  var TTL = 6 * 60 * 60 * 1000; // 6 hours
  var POLL_MS = 15000;

  var STATUS_INDEX = {
    pending: 0, new: 0, placed: 0, confirmed: 0, received: 0,
    accepted: 1, preparing: 1, in_progress: 1, cooking: 1,
    ready: 2, ready_for_pickup: 2, ready_for_delivery: 2,
    done: 3, completed: 3, picked_up: 3, delivered: 3,
    cancelled: -2, canceled: -2, rejected: -2, voided: -2
  };

  var CART_SELECTORS = [
    '#mobileCartButton',
    '.mobile-cart-button',
    '#cartBtn',
    '.sidebar-cart',
    '.cart-button'
  ];

  var ICONS = {
    check: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    clock: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    alert: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16.5h.01"/></svg>',
    bag: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 7h12l1.2 13H4.8L6 7z"/><path d="M9 10V6a3 3 0 0 1 6 0v4"/></svg>',
    cup: '<svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 9h1.2a2.8 2.8 0 0 1 0 5.6H17"/><path d="M4 9h13v5.5A5.5 5.5 0 0 1 11.5 20h-2A5.5 5.5 0 0 1 4 14.5V9z"/><path d="M8 3v3M12 3v3M16 3v3"/></svg>'
  };

  var overlay = null;
  var modal = null;
  var lastFocus = null;
  var pollTimer = null;
  var pollCode = '';
  var currentCode = '';
  var busy = false;
  var lastUpdated = 0;
  var tickTimer = null;

  function el(tag, cls) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    return node;
  }

  /* ------------------------------------------------------------- storage */

  function readSaved() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var saved = JSON.parse(raw);
      if (!saved || !saved.code) return null;
      if (!saved.at || Date.now() - saved.at > TTL) {
        localStorage.removeItem(STORAGE_KEY);
        return null;
      }
      return { code: String(saved.code), at: saved.at };
    } catch (e) {
      return null;
    }
  }

  function saveOrder(code) {
    var clean = String(code || '').trim();
    if (!clean) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ code: clean, at: Date.now() }));
    } catch (e) {}
    updateDot();
    if (overlay && !overlay.hidden && modal && clean !== currentCode) {
      currentCode = clean;
      var empty = modal.querySelector('.cst-empty');
      if (empty) empty.hidden = true;
      showChip(clean, '', '');
      showStages(true);
      paintStages(-1);
      setBanner('Checking your order\u2026', 'muted');
      refresh(clean);
      startPolling(clean);
    }
  }

  /* Forget the remembered order without touching what is on screen.
     Runs when an order finishes, so the dot goes out and the next open
     starts from the empty state. */
  function forgetSaved() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (e) {}
    updateDot();
  }

  function clearSaved() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (e) {}
    currentCode = '';
    updateDot();
    if (overlay && !overlay.hidden) paintNoOrder();
  }

  function updateDot() {
    var has = !!readSaved();
    var dots = document.querySelectorAll('.cs-track-dot');
    for (var i = 0; i < dots.length; i++) dots[i].hidden = !has;
    var btns = document.querySelectorAll('[data-cs-track]');
    for (var j = 0; j < btns.length; j++) {
      btns[j].setAttribute('aria-label', has ? 'Track your order \u2014 status available' : 'Track your order');
    }
  }

  /* ---------------------------------------------------------------- modal */

  function buildModal() {
    if (modal) return;
    overlay = el('div', 'cst-overlay');
    overlay.setAttribute('hidden', '');
    overlay.setAttribute('aria-hidden', 'true');

    modal = el('div', 'cst-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Order status');
    modal.innerHTML = [
      '<div class="cst-head">',
      '  <div class="cst-head-copy">',
      '    <h2 class="cst-title">Order status</h2>',
      '  </div>',
      '  <button class="cst-close" type="button" aria-label="Close order status">',
      '    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
      '  </button>',
      '</div>',
      '<div class="cst-chip" hidden>',
      '  <span class="cst-chip-icon">' + ICONS.cup + '</span>',
      '  <span class="cst-chip-text"><span class="cst-chip-label">Order </span><strong class="cst-chip-code"></strong><span class="cst-chip-when"></span></span>',
      '  <span class="cst-live" hidden>',
      '    <span class="cst-live-dot" aria-hidden="true"></span>Live',
      '  </span>',
      '</div>',
      '<div class="cst-body">',
      '  <ol class="cst-stages" aria-label="Order progress">',
      '    <li class="cst-stage"><span class="cst-connector" aria-hidden="true"></span><span class="cst-dot">1</span><span class="cst-label">Received</span><span class="cst-sub">Order placed</span></li>',
      '    <li class="cst-stage"><span class="cst-connector" aria-hidden="true"></span><span class="cst-dot">2</span><span class="cst-label">Preparing</span><span class="cst-sub">Being made now</span></li>',
      '    <li class="cst-stage"><span class="cst-dot">3</span><span class="cst-label">Ready</span><span class="cst-sub">' + '' + 'Almost yours</span></li>',
      '  </ol>',
      '  <div class="cst-banner" role="status" aria-live="polite">',
      '    <span class="cst-banner-icon"></span>',
      '    <span class="cst-banner-text"></span>',
      '  </div>',
      '</div>',
      '<div class="cst-empty" hidden>',
      '  <div class="cst-empty-icon">' + ICONS.cup + '</div>',
      '  <p class="cst-empty-title">No order on this device yet.</p>',
      '  <p class="cst-hint">Place an order and its progress shows up here automatically \u2014 no code to type.</p>',
      '</div>',
      '<div class="cst-footer">',
      '  <span class="cst-updated" aria-live="polite"></span>',
      '</div>'
    ].join('');

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    var closeBtn = modal.querySelector('.cst-close');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    // Backdrop clicks no longer close the sheet: only the X (or Escape) does.
  }

  function setBanner(text, tone) {
    if (!modal) return;
    var box = modal.querySelector('.cst-banner');
    if (!box) return;
    box.classList.remove('is-muted', 'is-bad', 'is-good');
    if (tone) box.classList.add(tone === 'muted' ? 'is-muted' : (tone === 'bad' ? 'is-bad' : 'is-good'));
    box.querySelector('.cst-banner-text').textContent = text;
    box.querySelector('.cst-banner-icon').innerHTML = tone === 'bad' ? ICONS.alert : (tone === 'good' ? ICONS.check : ICONS.clock);
  }

  function showStages(shown) {
    if (!modal) return;
    var body = modal.querySelector('.cst-body');
    if (body) body.hidden = !shown;
    var empty = modal.querySelector('.cst-empty');
    if (empty) empty.hidden = shown;
  }

  function showChip(code, placedAt, live) {
    if (!modal) return;
    var chip = modal.querySelector('.cst-chip');
    if (!chip) return;
    chip.hidden = !code;
    if (!code) return;
    chip.querySelector('.cst-chip-code').textContent = code;
    var when = formatTime(placedAt);
    var whenNode = chip.querySelector('.cst-chip-when');
    whenNode.textContent = when ? ' \u00b7 ' + when : '';
    var liveNode = chip.querySelector('.cst-live');
    if (liveNode) liveNode.hidden = !live;
  }

  function formatTime(value) {
    if (!value) return '';
    var d = new Date(value);
    if (isNaN(d.getTime())) return '';
    try {
      return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  function setUpdated(ts) {
    if (ts) lastUpdated = ts;
    if (!modal) return;
    var node = modal.querySelector('.cst-updated');
    if (!node) return;
    node.textContent = lastUpdated ? 'Updated ' + formatTime(lastUpdated) : '';
  }

  function paintStages(index) {
    if (!modal) return;
    var stages = modal.querySelectorAll('.cst-stage');
    for (var i = 0; i < stages.length; i++) {
      var stage = stages[i];
      var done = index >= 0 && (index >= 3 || i < index);
      var current = index >= 0 && index < 3 && i === index;
      stage.classList.toggle('is-done', done);
      stage.classList.toggle('is-current', current);
      stage.setAttribute('aria-current', current ? 'step' : 'false');
      var dot = stage.querySelector('.cst-dot');
      if (dot) dot.innerHTML = done ? ICONS.check : String(i + 1);
    }
  }

  function statusIndex(status) {
    if (!status) return -1;
    if (Object.prototype.hasOwnProperty.call(STATUS_INDEX, status)) return STATUS_INDEX[status];
    return 0;
  }

  function statusMessage(data, index) {
    var delivery = data && data.type === 'delivery';
    switch (index) {
      case 0: return 'We\u2019ve received your order.\u00A0We\u2019ll confirm it shortly.';
      case 1: return 'Your order is being prepared right now.';
      case 2: return delivery ? 'Your order is on its way.' : 'Your order is ready \u2014 we\u2019re serving it to your table.';
      case 3: return 'Order complete \u2014 enjoy!';
      default: return 'Checking your order\u2026';
    }
  }

  // The last stage means different things by handover: pickup waits at the
  // counter, delivery goes out to the address. The banner already knows this;
  // this keeps the stage labels saying the same thing.
  function paintStageLabels(type) {
    if (!modal) return;
    var stages = modal.querySelectorAll('.cst-stage');
    var last = stages[stages.length - 1];
    if (!last) return;
    var delivery = type === 'delivery';
    var label = last.querySelector('.cst-label');
    var sub = last.querySelector('.cst-sub');
    if (label) label.textContent = delivery ? 'On the way' : 'Ready';
    if (sub) sub.textContent = delivery ? 'On the way to you' : 'Served at your table';
  }

  function paint(data) {
    if (!modal) return;
    showChip(data.code, data.placedAt, data.statusIndex >= 0 && data.statusIndex < 3);
    var empty = modal.querySelector('.cst-empty');
    if (empty) empty.hidden = !!data.code;
    var index = statusIndex(data.status);
    var live = index >= 0 && index < 3;
    var liveNode = modal.querySelector('.cst-live');
    if (liveNode) liveNode.hidden = !live;
    // A refunded order is 'voided' exactly like a plain void, so the refund
    // record is the only way to tell them apart. Both keep the stage list
    // visible: hiding it used to hide the banner with it, which is why a
    // cancelled order showed "No order on this device yet." instead.
    if (data.refund) {
      showStages(true);
      paintStages(-1);
      var back = Number(data.refund.amount || 0);
      setBanner('This order was refunded' +
        (back ? ' \u2014 \u20B1' + back.toFixed(2) + ' was handed back' : '') +
        '. Please call the shop if that is unexpected.', 'muted');
      stopPolling();
      return;
    }

    if (index === -2) {
      showStages(true);
      paintStages(-1);
      setBanner(data.status === 'rejected'
        ? 'This order wasn\u2019t accepted \u2014 call the shop if that\u2019s unexpected.'
        : 'This order was cancelled \u2014 call the shop if that\u2019s unexpected.', 'bad');
      stopPolling();
      return;
    }
    // A GCash/Maya order exists from the moment the QR appears, but nothing
    // is paid yet. Say that plainly instead of "We have your order", so the
    // card never runs ahead of the money. The poll keeps going, and the
    // banner flips to Received by itself the moment the wallet confirms.
    if (data.status === 'pending') {
      paintStages(-1);
      setBanner('Order created \u2014 waiting for GCash/Maya to confirm. This card updates by itself.', 'muted');
      return;
    }
    showStages(true);
    paintStageLabels(data.type);
    paintStages(index < 0 ? -1 : index);
    setBanner(statusMessage(data, index), index >= 3 ? 'good' : '');
    if (index >= 3) {
      stopPolling();
      // The order was handed over. Forget the code for future visits and
      // restarts, but keep this completed order on screen until the customer
      // closes the modal. clearSaved() is not used here on purpose: it would
      // swap the screen for "No order" the moment the order completes.
      try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
      currentCode = '';
      updateDot();
    }
  }

  function paintNoOrder() {
    if (!modal) return;
    showChip('', '', false);
    showStages(false);
    setBanner('', null);
    lastUpdated = 0;
    setUpdated();
    var empty = modal.querySelector('.cst-empty');
    if (empty) empty.hidden = false;
    stopPolling();
  }

  function openModal() {
    buildModal();
    if (!overlay.hidden) return;
    lastFocus = document.activeElement;
    overlay.hidden = false;
    overlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('cst-locked');
    requestAnimationFrame(function () {
      if (overlay) overlay.classList.add('is-open');
    });

    var saved = readSaved();
    currentCode = saved ? saved.code : '';
    if (currentCode) {
      var empty = modal.querySelector('.cst-empty');
      if (empty) empty.hidden = true;
      showChip(currentCode, saved.at, false);
      showStages(true);
      paintStages(-1);
      setBanner('Checking your order\u2026', 'muted');
      refresh(currentCode);
      startPolling(currentCode);
    } else {
      paintNoOrder();
    }

    var closeBtn = modal.querySelector('.cst-close');
    setTimeout(function () {
      if (!closeBtn || !closeBtn.focus) return;
      try { closeBtn.focus({ preventScroll: true }); } catch (e) {}
    }, 80);
  }

  function closeModal() {
    if (!overlay || overlay.hidden) return;
    stopPolling();
    overlay.classList.remove('is-open');
    overlay.setAttribute('aria-hidden', 'true');
    setTimeout(function () {
      if (overlay && !overlay.classList.contains('is-open')) overlay.hidden = true;
      document.body.classList.remove('cst-locked');
    }, 260);
    if (lastFocus && lastFocus.focus) {
      try { lastFocus.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  /* ----------------------------------------------------------------- data */

  function normalize(payload) {
    var o = payload && payload.order ? payload.order : (payload || {});
    var type = String(o.order_type || o.type || payload.type || '').toLowerCase();
    var status = String(o.status || payload.status || '').toLowerCase();
    var idx = statusIndex(status);
    return {
      code: String(o.code || o.id || payload.code || currentCode || ''),
      status: status,
      statusIndex: idx,
      type: type,
      placedAt: o.placed_at || o.placedAt || o.created_at || o.createdAt || payload.placedAt || '',
      updatedAt: o.updated_at || o.updatedAt || payload.updatedAt || '',
      refund: payload.refund || o.refund || null
    };
  }

  function refresh(code) {
    if (busy) return;
    busy = true;
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () {
      if (ctrl) ctrl.abort();
    }, 12000);

    fetch(API + '/track/' + encodeURIComponent(code), {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      clearTimeout(timer);
      if (res.status === 404) return { notFound: true };
      if (res.status === 429) return { tooMany: true };
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (payload) {
      busy = false;
      if (payload && payload.notFound) {
        showChip(currentCode, '', false);
        showStages(false);
        setBanner('We couldn\u2019t find that order. It may be from an earlier session.', 'bad');
        stopPolling();
        return;
      }
      if (payload && payload.tooMany) {
        setBanner('Checking too often \u2014 give it a moment.', 'muted');
        return;
      }
      var data = normalize(payload);
      paint(data);
      if (data.statusIndex >= 3 || data.statusIndex === -2) forgetSaved();
      setUpdated(Date.now());
      if (data.statusIndex >= 0 && data.statusIndex < 3) startPolling(currentCode);
    }).catch(function (err) {
      clearTimeout(timer);
      busy = false;
      if (err && err.name === 'AbortError') return;
      setBanner('Can\u2019t reach the shop right now. Retrying\u2026', 'muted');
    });
  }

  function startPolling(code) {
    stopPolling();
    if (!code) return;
    pollCode = code;
    pollTimer = setInterval(function () {
      if (!overlay || overlay.hidden) return;
      if (pollCode !== currentCode) return;
      refresh(pollCode);
    }, POLL_MS);
  }

  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
    pollCode = '';
  }

  /* -------------------------------------------------------------- trigger */

  var TRACK_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6.2-5.3-6.2-10.2A6.2 6.2 0 0 1 18.2 10.8C18.2 15.7 12 21 12 21z"/><circle cx="12" cy="10.4" r="2.3"/></svg>';

  function mountButtons() {
    if (!document.body) return;
    var carts = [];
    for (var s = 0; s < CART_SELECTORS.length; s++) {
      var nodes = document.querySelectorAll(CART_SELECTORS[s]);
      for (var n = 0; n < nodes.length; n++) {
        if (carts.indexOf(nodes[n]) === -1) carts.push(nodes[n]);
      }
    }
    for (var c = 0; c < carts.length; c++) {
      var cart = carts[c];
      var parent = cart.parentElement;
      if (!parent) continue;
      if (parent.querySelector('[data-cs-track]')) continue;
      var compact = parent.classList.contains('mobile-topbar') ||
        parent.classList.contains('mobile-cart-bar') ||
        cart.id === 'mobileCartButton' ||
        cart.classList.contains('mobile-cart-button');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cs-track-btn' + (compact ? ' is-compact' : '');
      btn.setAttribute('data-cs-track', '');
      btn.setAttribute('aria-label', 'Track your order');
      btn.innerHTML = TRACK_ICON +
        '<span class="cs-track-label">Track order</span>' +
        '<span class="cs-track-dot" hidden></span>';
      btn.addEventListener('click', openModal);
      parent.insertBefore(btn, cart);
    }
    updateDot();
  }

  /* --------------------------------------------------------------- wiring */

  function wrapFetch() {
    if (window.__csTrackFetchWrapped) return;
    if (typeof window.fetch !== 'function') return;
    window.__csTrackFetchWrapped = true;
    var nativeFetch = window.fetch;
    window.fetch = function (input, init) {
      var method = 'GET';
      var url = '';
      if (typeof Request !== 'undefined' && input instanceof Request) {
        method = input.method || 'GET';
        url = input.url || '';
      } else {
        method = (init && init.method) || 'GET';
        url = typeof input === 'string' ? input : String(input || '');
      }
      var isCreate = false;
      var isOnline = false;
      if (String(method).toUpperCase() === 'POST') {
        try {
          var path = new URL(url, window.location.origin).pathname.replace(/\/+$/, '');
          isCreate = path === '/api/orders';
          isOnline = path === '/api/checkout/start';
        } catch (e) {
          isCreate = false;
          isOnline = false;
        }
      }
      var request = nativeFetch.apply(window, arguments);
      if (isCreate || isOnline) {
        request.then(function (res) {
          if (!res || !res.ok) return;
          res.clone().json().then(function (data) {
            // The QR start reply names the order code `orderCode` (and `code`).
            // A normal order reply exposes it as `id`.
            var code = isOnline
              ? (data && (data.orderCode || data.code))
              : (data && (data.code || data.id || (data.order && (data.order.code || data.order.id))));
            if (code) saveOrder(code);
          }).catch(function () {});
        }).catch(function () {});
      }
      return request;
    };
  }

  function init() {
    wrapFetch();
    mountButtons();
    setTimeout(mountButtons, 700);
    setTimeout(mountButtons, 2200);

    var debounce = null;
    if (window.MutationObserver && document.body) {
      new MutationObserver(function () {
        if (debounce) clearTimeout(debounce);
        debounce = setTimeout(mountButtons, 150);
      }).observe(document.body, { childList: true, subtree: true });
    }

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && overlay && !overlay.hidden) {
        e.preventDefault();
        closeModal();
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (!overlay || overlay.hidden || !currentCode) return;
      if (document.hidden) {
        stopPolling();
      } else {
        refresh(currentCode);
        startPolling(currentCode);
      }
    });
  }

  window.CSTracking = {
    open: openModal,
    close: closeModal,
    remember: saveOrder,
    clear: clearSaved
  };

  console.log('[track] loaded');

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();