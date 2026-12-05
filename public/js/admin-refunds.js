/* =========================================================
   admin-refunds.js — ONE refund modal, two views
     ledger : opened from the "Refunded today" card
     record : opened from a ledger row, or straight from a refunded order in "Recent orders"
   Loaded after js/admin.js. Builds its own dialog, so admin.html needs no new markup.
   ========================================================= */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  const label = (s) => { const t = String(s ?? '').trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : '—'; };

  const stamp = (v) => { if (!v) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; };
  const clock = (d) => d.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  const midnight = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };

  function dayLabel(v) {
    const d = stamp(v);
    if (!d) return 'Earlier';
    const days = Math.round((midnight(new Date()) - midnight(d)) / 86400000);
    if (days <= 0) return 'Today';
    if (days === 1) return 'Yesterday';
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: sameYear ? undefined : 'numeric' });
  }
  const rowTime = (v) => { const d = stamp(v); return d ? clock(d) : (String(v ?? '').trim() || '—'); };
  const longWhen = (v) => {
    const d = stamp(v);
    if (!d) return String(v ?? '').trim() || '—';
    return d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) + ' · ' + clock(d);
  };

  // ---------- the dialog (single shell for both views) ----------
  const dialog = document.createElement('dialog');
  dialog.className = 'rf-dialog';
  dialog.id = 'rfDialog';
  dialog.setAttribute('aria-labelledby', 'rfTitle');
  dialog.innerHTML =
    '<div class="rf-shell">' +
      '<header class="rf-head">' +
        '<div class="rf-head-top">' +
          '<p class="rf-eyebrow" id="rfEyebrow">Refunds</p>' +
          '<button type="button" class="rf-x" id="rfClose" aria-label="Close">&times;</button>' +
        '</div>' +
        '<div class="rf-title-row"><h2 class="rf-title" id="rfTitle">Refunded orders</h2><span class="rf-pill" id="rfPill" hidden>Refunded</span></div>' +
        '<div class="rf-sum" id="rfSum" hidden>' +
          '<div><span class="rf-sum-label" id="rfSumLabel"></span><strong id="rfSumAmount"></strong></div>' +
          '<span class="rf-sum-note" id="rfSumNote"></span>' +
        '</div>' +
      '</header>' +
      '<div class="rf-body" id="rfBody" tabindex="-1"></div>' +
      '<footer class="rf-actions" id="rfActions" hidden></footer>' +
    '</div>';
  document.body.appendChild(dialog);

  const state = { rows: [], nextBefore: null, count: null, total: null, listLoaded: false, current: null, token: 0, retry: null };

  function setHead({ eyebrow, title, pill = false, sum = null }) {
    $('rfEyebrow').textContent = eyebrow;
    $('rfTitle').textContent = title;
    $('rfPill').hidden = !pill;
    const box = $('rfSum');
    if (!sum) { box.hidden = true; return; }
    $('rfSumLabel').textContent = sum.label;
    $('rfSumAmount').textContent = sum.amount;
    $('rfSumNote').textContent = sum.note || '';
    box.hidden = false;
  }
  function setBody(html) {
    const b = $('rfBody');
    b.innerHTML = html;
    b.scrollTop = 0;
    b.classList.remove('rf-enter');
    void b.offsetWidth;                       // restart the small fade-in
    b.classList.add('rf-enter');
  }
  function setActions(html) { const a = $('rfActions'); a.innerHTML = html; a.hidden = !html; }
  function flash(msg) {
    const b = $('rfBody');
    let el = b.querySelector('.rf-error');
    if (!el) { el = document.createElement('p'); el.className = 'rf-error'; el.setAttribute('role', 'alert'); b.prepend(el); }
    el.textContent = msg;
  }

  const skeleton = (n = 4) =>
    '<ul class="rf-list" aria-hidden="true">' + Array.from({ length: n }, () => '<li class="rf-skel"><span></span><span></span></li>').join('') + '</ul>' +
    '<p class="rf-sr" role="status">Loading…</p>';
  const emptyState = (title, text, extra = '') =>
    '<div class="rf-empty">' +
      '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/></svg>' +
      '<b>' + esc(title) + '</b><span>' + esc(text) + '</span>' + extra +
    '</div>';

  // ---------- server shapes (tolerant, so a route tweak can't blank the modal) ----------
  function normalize(json) {
    const list = Array.isArray(json) ? json : (json && (json.refunds || json.rows || json.items)) || [];
    return {
      rows: list.map((r) => ({
        id: r.id ?? r.refundId ?? r.refund_id ?? null,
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
    const res = await fetch('/api/admin/refunds' + (before ? '?before=' + encodeURIComponent(before) : ''), { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('Could not load refunds.');
    return normalize(await res.json());
  }

  // ---------- ledger view ----------
  const rowHtml = (r, i) =>
    '<li class="rf-item">' +
      '<button type="button" class="rf-row" data-refund="' + i + '">' +
        '<span class="rf-main">' +
          '<span class="rf-code">' + esc(r.code) + '<i>' + esc(r.name) + '</i></span>' +
          (r.reason ? '<span class="rf-reason" title="' + esc(r.reason) + '">' + esc(r.reason) + '</span>' : '') +
        '</span>' +
        '<span class="rf-meter"><span class="rf-amount">&minus;' + money(r.amount) + '</span><span class="rf-when">' + esc(rowTime(r.at)) + '</span></span>' +
      '</button>' +
      (r.id === null ? '' : '<button type="button" class="rf-hide" data-hide="' + esc(String(r.id)) + '" aria-label="Hide ' + esc(r.code) + ' from this list">Hide</button>') +
    '</li>';

  function renderList() {
    state.current = null;
    state.retry = null;
    setActions('');
    if (!state.rows.length) {
      setHead({ eyebrow: 'Refunds', title: 'Refunded orders' });
      setBody(emptyState('No refunds yet', 'A refund you make from an order will show up here.'));
      return;
    }
    const loaded = state.rows.length;
    // The server's count/total may describe only "today" (what the card shows). Trust them only when
    // they are at least as large as what is listed; otherwise add up the listed rows.
    const useServer = state.count !== null && state.count >= loaded;
    const total = useServer && state.total !== null ? state.total : state.rows.reduce((s, r) => s + r.amount, 0);
    const count = useServer ? state.count : loaded;
    const partial = !useServer && Boolean(state.nextBefore);          // more pages exist than are shown
    const note = partial ? loaded + ' shown · more below' : count > loaded ? loaded + ' of ' + count + ' refunds' : count + (count === 1 ? ' refund' : ' refunds');
    setHead({ eyebrow: 'Refunds', title: 'Refunded orders', sum: { label: partial ? 'Total shown' : 'Total refunded', amount: money(total), note } });

    let html = '', lastKey = null;
    state.rows.forEach((r, i) => {                       // group by day, keeping the newest-first order
      const d = stamp(r.at), key = d ? midnight(d) : 0;
      if (key !== lastKey) {
        if (lastKey !== null) html += '</ul>';
        html += '<h3 class="rf-day">' + esc(dayLabel(r.at)) + '</h3><ul class="rf-list">';
        lastKey = key;
      }
      html += rowHtml(r, i);
    });
    html += '</ul>';
    if (state.nextBefore) html += '<div class="rf-more"><button type="button" id="rfMore">Load 25 more</button></div>';
    setBody(html);
    state.listLoaded = true;
  }

  async function loadList() {
    const token = ++state.token;
    state.current = null;
    state.retry = loadList;
    setHead({ eyebrow: 'Refunds', title: 'Refunded orders' });
    setActions('');
    setBody(skeleton());
    try {
      const page = await readPage(null);
      if (token !== state.token) return;
      state.rows = page.rows; state.nextBefore = page.nextBefore; state.count = page.count; state.total = page.total;
      renderList();
    } catch (err) {
      if (token !== state.token) return;
      setBody(emptyState('Refunds are out of reach', err.message || 'Could not load refunds.', '<button type="button" class="rf-btn" id="rfRetry">Try again</button>'));
    }
  }

  async function loadMore(btn) {
    btn.disabled = true; btn.textContent = 'Loading…';
    try {
      const page = await readPage(state.nextBefore);
      const seen = new Set(state.rows.map((r) => String(r.id)));
      page.rows.forEach((r) => { if (r.id === null || !seen.has(String(r.id))) state.rows.push(r); });
      state.nextBefore = page.nextBefore;
      if (page.count !== null) state.count = page.count;
      if (page.total !== null) state.total = page.total;
      renderList();
    } catch (err) {
      btn.disabled = false; btn.textContent = 'Load 25 more';
      flash(err.message || 'Could not load more refunds.');
    }
  }

  // ---------- record view ----------
  function paintRecord(row, d) {
    d = d || {};
    const id = d.id ?? d.refundId ?? d.refund_id ?? row.id;
    const code = d.code || row.code;
    const amount = num(d.amount) ?? row.amount;
    const at = d.createdAt || d.created_at || row.at;
    const whenText = d.date && d.time ? d.date + ' · ' + d.time : longWhen(at);
    const reason = d.reason || row.reason;
    const paid = d.paidDate ? d.paidDate + (d.paidTime ? ' · ' + d.paidTime : '') : '';
    state.current = { ...row, id };

    setHead({ eyebrow: 'Refund record', title: 'Order ' + code, pill: true, sum: { label: 'Amount refunded', amount: money(amount), note: whenText } });

    const facts = [['Refunded by', d.staff || row.staff], ['Customer', d.customer || row.name], ['Order type', label(d.type || row.type)]];
    if (d.method) facts.push(['Payment method', d.method]);
    if (d.merchantRef) facts.push(['Merchant ref', d.merchantRef, 'rf-mono']);

    setBody(
      (reason ? '<section class="rf-reason-box"><span class="rf-k">Reason</span><p>' + esc(reason) + '</p></section>' : '') +
      (paid
        ? '<ol class="rf-steps"><li><i></i><b>Paid</b><span>' + esc(paid) + '</span></li><li><i></i><b>Refunded</b><span>' + esc(whenText) + '</span></li></ol>'
        : '') +
      '<dl class="rf-facts">' + facts.map(([k, v, c]) => '<div><dt>' + esc(k) + '</dt><dd class="' + (c || '') + '">' + esc(v) + '</dd></div>').join('') + '</dl>' +
      '<p class="rf-note">The payment and its receipt stay on record. The money was handed back at the counter.</p>'
    );
    setActions(
      '<button type="button" class="rf-btn" id="rfBack">&larr; All refunds</button>' +
      (id === null || id === undefined ? '' : '<button type="button" class="rf-hide rf-hide--lg" data-hide="' + esc(String(id)) + '">Hide this refund</button>')
    );
  }

  async function showRecord(row) {
    const token = ++state.token;
    state.current = row;
    state.retry = () => showRecord(row);
    setActions('');
    setHead({ eyebrow: 'Refund record', title: 'Order ' + row.code, pill: true });
    setBody(skeleton(3));

    let detail = null, status = 0;
    try {
      const res = await fetch('/api/admin/refunds/' + encodeURIComponent(row.code), { headers: { Accept: 'application/json' } });
      status = res.status;
      if (res.ok) detail = await res.json();
    } catch (err) { detail = null; }
    if (token !== state.token) return;

    if (!detail && row.amount === null) {               // opened by code only, so there is nothing to fall back on
      setHead({ eyebrow: 'Refund record', title: 'Order ' + row.code });
      setBody(emptyState(status === 404 ? 'No refund on this order' : 'Could not load this refund',
        status === 404 ? 'This order has no refund record.' : 'Check the connection and try again.',
        status === 404 ? '' : '<button type="button" class="rf-btn" id="rfRetry">Try again</button>'));
      setActions('<button type="button" class="rf-btn" id="rfBack">&larr; All refunds</button>');
      return;
    }
    paintRecord(row, detail);
  }

  // ---------- hide: two taps (no dialog on top of a dialog) ----------
  const armTimers = new WeakMap();
  function disarm(btn) {
    clearTimeout(armTimers.get(btn)); armTimers.delete(btn);
    btn.dataset.armed = ''; btn.classList.remove('is-armed');
    if (btn.dataset.restore) btn.textContent = btn.dataset.restore;
  }
  function arm(btn, run) {
    if (btn.dataset.armed === '1') { disarm(btn); run(); return; }
    btn.dataset.restore = btn.textContent; btn.dataset.armed = '1';
    btn.classList.add('is-armed'); btn.textContent = 'Sure?';
    armTimers.set(btn, setTimeout(() => disarm(btn), 4000));
  }
  async function sendHide(btn, id) {
    if (btn.dataset.busy === '1') return;
    btn.dataset.busy = '1'; btn.disabled = true; btn.textContent = 'Hiding…';
    try {
      const res = await fetch('/api/admin/refunds/' + encodeURIComponent(id) + '/hide', { method: 'POST', headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('Could not hide this refund.');
      const gone = state.rows.find((r) => String(r.id) === String(id));
      state.rows = state.rows.filter((r) => String(r.id) !== String(id));
      if (gone && state.count !== null) state.count = Math.max(0, state.count - 1);
      if (gone && state.total !== null) state.total = Math.max(0, state.total - gone.amount);
      if (state.listLoaded) renderList(); else loadList();
    } catch (err) {
      btn.dataset.busy = ''; btn.disabled = false; disarm(btn);
      flash(err.message || 'Could not hide this refund.');
    }
  }

  // ---------- one click handler for the whole dialog ----------
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) { dialog.close(); return; }          // click on the dark backdrop
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.hide) { arm(t, () => sendHide(t, t.dataset.hide)); return; }
    if (t.id === 'rfClose') { dialog.close(); return; }
    if (t.id === 'rfBack') { if (state.listLoaded) renderList(); else loadList(); return; }
    if (t.id === 'rfMore') { loadMore(t); return; }
    if (t.id === 'rfRetry') { if (state.retry) state.retry(); return; }
    if (t.dataset.refund !== undefined) { const row = state.rows[Number(t.dataset.refund)]; if (row) showRecord(row); }
  });
  dialog.addEventListener('close', () => { state.token++; });      // drop any answer that arrives after closing

  // ---------- public entry points ----------
  function openShell() { if (!dialog.open) dialog.showModal(); dialog.focus(); }
  function openList() { openShell(); state.listLoaded = false; state.rows = []; loadList(); }
  function openRecord(code) {
    openShell();
    state.listLoaded = false;                                     // "All refunds" will fetch a fresh list
    showRecord({ id: null, code: String(code), name: '—', type: '', amount: null, reason: '', staff: '—', at: null });
  }
  window.CoffeeSpotRefunds = { openList, openRecord };

  // ---------- entry 1: the "Refunded today" card ----------
  function tagCard() {
    const stats = $('adStats');
    if (!stats) return;
    stats.querySelectorAll('.ad-stat').forEach((card) => {
      if (card.classList.contains('is-clickable') || !/refund/i.test(card.textContent)) return;
      card.classList.add('is-clickable');
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', 'Refunded today. Open the refund ledger.');
      const more = document.createElement('span');
      more.className = 'ad-stat-more';
      more.textContent = 'View list \u203a';
      card.appendChild(more);
      card.addEventListener('click', openList);
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openList(); } });
    });
  }
  const stats = $('adStats');
  if (stats) new MutationObserver(tagCard).observe(stats, { childList: true });
  tagCard();

  // ---------- entry 2: a refunded order in "Recent orders" ----------
  // Runs before admin.js's own click handler and stops it, so the old single-record dialog never opens as well.
  const refundedRow = (el) => {
    const tr = el.closest && el.closest('#adOrders tbody tr');
    const badge = tr && tr.querySelector('.ad-badge');
    return badge && (badge.dataset.s === 'refunded' || /refund/i.test(badge.textContent)) ? tr : null;
  };
  const rowCode = (tr) => ((tr.querySelector('b') || tr.cells[0] || {}).textContent || '').trim();
  document.addEventListener('click', (e) => {
    const tr = refundedRow(e.target);
    if (!tr || !rowCode(tr)) return;
    e.stopImmediatePropagation();
    openRecord(rowCode(tr));
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const tr = refundedRow(e.target);
    if (!tr || e.target !== tr || !rowCode(tr)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    openRecord(rowCode(tr));
  }, true);
  const orders = $('adOrders');
  const tagRows = () => {
    if (!orders) return;
    orders.querySelectorAll('tbody tr').forEach((tr) => {
      if (!refundedRow(tr)) return;
      tr.classList.add('rf-clickable'); tr.setAttribute('tabindex', '0'); tr.setAttribute('role', 'button');
      tr.setAttribute('aria-label', 'Open refund record for ' + rowCode(tr));
    });
  };
  if (orders) new MutationObserver(tagRows).observe(orders, { childList: true });
  tagRows();
})();