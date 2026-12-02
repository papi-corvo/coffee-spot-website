/* =========================================================
   admin-refunds.js
   "Refunded today" card -> refund ledger -> one record
   Loaded after js/admin.js on the admin page.
   ========================================================= */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const label = (s) => {
    const t = String(s ?? '').trim();
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : '—';
  };
  const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

  const stamp = (v) => {
    if (!v) return null;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const clock = (d) => d.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  const midnight = (d) => {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    return x.getTime();
  };

  // "10:56 PM" today, "Yesterday", "3 days ago", then "Nov 29"
  function when(v) {
    const d = stamp(v);
    if (!d) return String(v ?? '').trim() || '—';
    const days = Math.round((midnight(new Date()) - midnight(d)) / 86400000);
    if (days <= 0) return clock(d);
    if (days === 1) return 'Yesterday';
    if (days < 7) return days + ' days ago';
    return d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
  }
  function fullWhen(v) {
    const d = stamp(v);
    if (!d) return String(v ?? '').trim() || '—';
    return d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) + ' · ' + clock(d);
  }

  // ---------- dialog shell (built here so admin.html stays untouched) ----------
  const dialog = document.createElement('dialog');
  dialog.className = 'ad-dialog';
  dialog.id = 'refundListDialog';
  dialog.tabIndex = -1;
  dialog.innerHTML =
    '<div class="ad-refund-head">' +
      '<p class="ad-refund-eyebrow" id="refundEyebrow">Refunds</p>' +
      '<h2 id="refundTitle">Refunded orders</h2>' +
      '<div class="ad-refund-sum" id="refundSum" hidden>' +
        '<strong id="refundSumAmount"></strong>' +
        '<span id="refundSumNote"></span>' +
      '</div>' +
      '<button type="button" class="ad-dialog-x" id="refundListClose" aria-label="Close">&times;</button>' +
    '</div>' +
    '<div class="ad-refund-today" id="refundToday" hidden></div>' +
    '<div class="ad-refund-body" id="refundListBody" tabindex="-1"></div>';
  document.body.appendChild(dialog);

  $('refundListClose').addEventListener('click', () => dialog.close());

  // ---------- state ----------
  const state = { rows: [], nextBefore: null, count: null, total: null, current: null };

  function setBody(html) {
    $('refundListBody').innerHTML = html;
    $('refundListBody').scrollTop = 0;
  }

  function setSum(amount, note) {
    const sum = $('refundSum');
    if (amount === null || amount === undefined) {
      sum.hidden = true;
      return;
    }
    $('refundSumAmount').textContent = money(amount);
    $('refundSumNote').textContent = note || '';
    sum.hidden = false;
  }

    // the strip under the head: what came back today, worked out from the rows
  function setToday(amount, count, partial) {
    const el = $('refundToday');
    if (!el) return;
    if (amount === null || amount === undefined) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    el.innerHTML =
      '<span class="ad-refund-today-label">Today</span>' +
      '<span class="ad-refund-today-value">' +
        (count
          ? money(amount) + ' <i>' + count + (count === 1 ? ' refund' : ' refunds') + (partial ? ' so far' : '') + '</i>'
          : 'Nothing refunded yet') +
      '</span>';
    el.hidden = false;
  }

  function isToday(v) {
    const d = stamp(v);
    return !!d && midnight(d) === midnight(new Date());
  }

  function paintToday() {
    const rows = state.rows.filter((r) => isToday(r.at));
    if (!rows.length) {
      setToday(0, 0, false);
      return;
    }
    const amount = rows.reduce((s, r) => s + r.amount, 0);
    // newest first: today's rows sit at the top, so this is exact unless a
    // whole page is today and there is still more to load
    const partial = !!state.nextBefore && rows.length === state.rows.length;
    setToday(amount, rows.length, partial);
  }

  function flash(msg) {
    const body = $('refundListBody');
    let el = body.querySelector('.ad-refund-error');
    if (!el) {
      el = document.createElement('p');
      el.className = 'ad-refund-error';
      body.prepend(el);
    }
    el.textContent = msg;
  }

  // ---------- server shapes (tolerant, so a route tweak can't blank the list) ----------
  function normalize(json) {
    const list = Array.isArray(json)
      ? json
      : (json && (json.refunds || json.rows || json.items)) || [];

    return {
      rows: list.map((r) => ({
        id: r.id ?? r.refundId ?? null,
        code: r.code || r.orderCode || r.order_code || '—',
        name: r.name || r.customer || r.customerName || '—',
        type: r.type || r.orderType || r.order_type || '',
        amount: num(r.amount) ?? 0,
        reason: r.reason || '',
        staff: r.staff || r.refundedBy || r.refunded_by || '—',
        at: r.createdAt || r.created_at || null,
      })),
      count: num(json && (json.count ?? json.refundCount)),
      total: num(json && json.total),
      nextBefore: (json && (json.nextBefore ?? json.next_before)) || null,
    };
  }

  async function readPage(before) {
    const res = await fetch('/api/admin/refunds' + (before ? '?before=' + encodeURIComponent(before) : ''), {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error('Could not load refunds.');
    return normalize(await res.json());
  }

  // ---------- list ----------
  function renderList() {
    $('refundEyebrow').textContent = 'Refunds';
    $('refundTitle').textContent = 'Refunded orders';
    state.current = null;

    if (!state.rows.length) {
      setSum(null);
      setToday(0, 0, false);
      setBody(
        '<div class="ad-refund-empty">' +
          '<b>No refunds here yet</b>' +
          '<span>A refund you make from an order shows up in this ledger.</span>' +
        '</div>'
      );
      return;
    }

    const loaded = state.rows.length;
    const sum = state.rows.reduce((s, r) => s + r.amount, 0);
    const note = loaded + (loaded === 1 ? ' refund' : ' refunds') + (state.nextBefore ? ' · newest first' : '');

    setSum(sum, note);
    paintToday();

    setBody(
      '<ul class="ad-refund-list">' +
      state.rows.map((r, i) =>
        '<li class="ad-refund-item">' +
          '<button type="button" class="ad-refund-row" data-refund="' + i + '">' +
            '<span class="ad-refund-main">' +
              '<span class="ad-refund-code">' + esc(r.code) + '<i>' + esc(r.name) + '</i></span>' +
              (r.reason ? '<span class="ad-refund-reason" title="' + esc(r.reason) + '">' + esc(r.reason) + '</span>' : '') +
            '</span>' +
            '<span class="ad-refund-meter">' +
              '<span class="ad-refund-amount">' + money(r.amount) + '</span>' +
              '<span class="ad-refund-when">' + esc(when(r.at)) + '</span>' +
            '</span>' +
          '</button>' +
          (r.id === null ? '' :
            '<button type="button" class="ad-refund-hide" data-hide="' + esc(String(r.id)) + '" ' +
              'aria-label="Hide ' + esc(r.code) + ' from this list">Hide</button>') +
        '</li>'
      ).join('') +
      '</ul>' +
      (state.nextBefore
        ? '<div class="ad-refund-foot"><button type="button" class="ad-refund-more" id="refundMore">Load 25 more</button></div>'
        : '<div class="ad-refund-foot"></div>')
    );
  }

  // ---------- one record ----------
  function paintRecord(row, detail) {
    const d = detail || {};
    const amount = num(d.amount) ?? row.amount;
    const staff = d.staff || row.staff || '—';
    const at = d.createdAt || d.created_at || row.at;
    const name = d.customer || row.name || '—';
    const whenText = d.date && d.time ? d.date + ' · ' + d.time : fullWhen(at);

    $('refundEyebrow').textContent = 'Refund record';
    $('refundTitle').textContent = d.code || row.code;
    setSum(amount, 'refunded to ' + name);
    setToday(null);

    const facts = [
      ['Customer', name],
      ['Order type', label(d.type || row.type)],
      ['Refunded', whenText],
      ['Handled by', staff],
    ];
    if (d.method) facts.push(['Method', d.method]);
    if (d.merchantRef) facts.push(['Merchant ref', d.merchantRef]);
    if (d.paidDate) facts.push(['Originally paid', d.paidDate + (d.paidTime ? ' · ' + d.paidTime : '')]);

    setBody(
      '<button type="button" class="ad-refund-back" data-back="1">&larr; All refunds</button>' +
      '<div class="ad-refund-why">' +
        '<span class="ad-refund-why-label">Reason</span>' +
        '<p class="ad-refund-why-text">' + esc(d.reason || row.reason || '—') + '</p>' +
      '</div>' +
      '<dl class="ad-refund-facts">' +
        facts.map(([k, v]) => '<div><dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd></div>').join('') +
      '</dl>' +
      '<div class="ad-refund-actions">' +
        '<button type="button" class="ad-refund-back" data-back="1">Back to ledger</button>' +
        (row.id === null ? '' :
          '<button type="button" class="ad-refund-hide" data-hide="' + esc(String(row.id)) + '">Hide refund</button>') +
      '</div>'
    );
  }

  async function openRecord(row) {
    state.current = row;
    $('refundEyebrow').textContent = 'Refund record';
    $('refundTitle').textContent = row.code;
    setSum(row.amount, 'refunded to ' + (row.name || '—'));
    setToday(null);
    setBody('<div class="ad-refund-empty"><b>Loading refund</b><span>One moment.</span></div>');

    let detail = null;
    try {
      const res = await fetch('/api/admin/refunds/' + encodeURIComponent(row.code), { headers: { Accept: 'application/json' } });
      if (res.ok) detail = await res.json();
    } catch (err) {
      detail = null; // fall back to what the list already knows
    }
    if (state.current === row) paintRecord(row, detail);
  }

  // ---------- hide: two taps, no dialog on top of a dialog ----------
  const armTimers = new WeakMap();

  function disarm(btn) {
    clearTimeout(armTimers.get(btn));
    armTimers.delete(btn);
    btn.dataset.armed = '';
    btn.classList.remove('is-armed');
    if (btn.dataset.restore) btn.textContent = btn.dataset.restore;
  }

  function arm(btn, run) {
    if (btn.dataset.armed === '1') {
      disarm(btn);
      run();
      return;
    }
    btn.dataset.restore = btn.textContent;
    btn.dataset.armed = '1';
    btn.classList.add('is-armed');
    btn.textContent = 'Sure?';
    armTimers.set(btn, setTimeout(() => disarm(btn), 4000));
  }

  async function sendHide(btn, row) {
    if (btn.dataset.busy === '1') return;
    btn.dataset.busy = '1';
    btn.disabled = true;
    btn.textContent = 'Hiding...';

    try {
      const res = await fetch('/api/admin/refunds/' + encodeURIComponent(String(row.id)) + '/hide', {
        method: 'POST',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error('Could not hide this refund.');

      state.rows = state.rows.filter((r) => String(r.id) !== String(row.id));
      if (state.count !== null) state.count = Math.max(0, state.count - 1);
      if (state.total !== null) state.total = Math.max(0, state.total - row.amount);

      btn.dataset.busy = '';
      renderList();
    } catch (err) {
      btn.dataset.busy = '';
      btn.disabled = false;
      btn.dataset.armed = '';
      btn.classList.remove('is-armed');
      btn.textContent = btn.dataset.restore || 'Hide';
      flash(err.message || 'Could not hide this refund.');
    }
  }

  // ---------- click-through ----------
  $('refundListBody').addEventListener('click', (e) => {
    const hideBtn = e.target.closest('[data-hide]');
    if (hideBtn) {
      const id = hideBtn.dataset.hide;
      const row =
        (state.current && String(state.current.id) === id ? state.current : null) ||
        state.rows.find((r) => String(r.id) === id);
      if (row) arm(hideBtn, () => sendHide(hideBtn, row));
      return;
    }

    if (e.target.closest('[data-back]')) {
      renderList();
      return;
    }

    const more = e.target.closest('#refundMore');
    if (more) {
      loadMore(more);
      return;
    }

    const rowBtn = e.target.closest('[data-refund]');
    if (rowBtn) {
      const row = state.rows[Number(rowBtn.dataset.refund)];
      if (row) openRecord(row);
    }
  });

  async function loadMore(btn) {
    btn.disabled = true;
    btn.textContent = 'Loading...';
    try {
      const page = await readPage(state.nextBefore);
      const seen = new Set(state.rows.map((r) => String(r.id)));
      page.rows.forEach((r) => {
        if (r.id !== null && seen.has(String(r.id))) return;
        state.rows.push(r);
      });
      state.nextBefore = page.nextBefore;
      if (page.count !== null) state.count = page.count;
      if (page.total !== null) state.total = page.total;
      renderList();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Load 25 more';
      flash(err.message || 'Could not load more refunds.');
    }
  }

  // ---------- open (always fresh, so a just-made refund shows up) ----------
  async function openList() {
    if (!dialog.open) dialog.showModal();
    dialog.focus();

    state.rows = [];
    state.nextBefore = null;
    state.count = null;
    state.total = null;
    state.current = null;

    $('refundEyebrow').textContent = 'Refunds';
    $('refundTitle').textContent = 'Refunded orders';
    setSum(null);
    setToday(null);
    setBody('<div class="ad-refund-empty"><b>Loading refunds</b><span>One moment.</span></div>');

    try {
      const page = await readPage(null);
      state.rows = page.rows;
      state.nextBefore = page.nextBefore;
      state.count = page.count;
      state.total = page.total;
      renderList();
    } catch (err) {
      setBody(
        '<div class="ad-refund-empty"><b>Refunds are out of reach</b><span>' +
          esc(err.message || 'Could not load refunds.') +
        '</span></div>'
      );
    }
  }

  // ---------- make the "Refunded today" card the entry point ----------
  function tagCard() {
    const stats = $('adStats');
    if (!stats) return;

    stats.querySelectorAll('.ad-stat').forEach((card) => {
      if (card.classList.contains('is-clickable')) return;
      if (!/refund/i.test(card.textContent)) return;

      card.classList.add('is-clickable');
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('title', 'View the refunded orders');
      card.setAttribute('aria-label', 'Refunded today. Open the refund ledger.');

      const more = document.createElement('span');
      more.className = 'ad-stat-more';
      more.textContent = 'View list \u203a';
      card.appendChild(more);

      card.addEventListener('click', openList);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openList();
        }
      });
    });
  }

  const stats = $('adStats');
  if (stats) new MutationObserver(tagCard).observe(stats, { childList: true });
  tagCard();
})();