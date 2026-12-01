/* =========================================================
   admin-refunds.js
   Refunded today card -> list of refunded orders -> record
   Loaded after js/admin.js on the admin page.
   ========================================================= */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const peso = (n) => '₱' + Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const label = (s) => {
    const t = String(s ?? '').trim();
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : '—';
  };
  const label = (s) => {
    const t = String(s ?? '').trim();
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : '—';
  };

  // ---------- dialog shell (built here so admin.html stays untouched) ----------
  const dialog = document.createElement('dialog');
  dialog.className = 'ad-dialog';
  dialog.id = 'refundListDialog';
  dialog.tabIndex = -1;
  dialog.innerHTML =
    '<div class="ad-refund-head">' +
      '<div>' +
        '<h2 id="refundTitle">Refunded today</h2>' +
        '<p class="ad-refund-sub" id="refundListSub"></p>' +
      '</div>' +
      '<button type="button" class="ad-dialog-x" id="refundListClose" aria-label="Close">&times;</button>' +
    '</div>' +
    '<div class="ad-refund-body" id="refundListBody"></div>';
  document.body.appendChild(dialog);

  $('refundListClose').addEventListener('click', () => dialog.close());

  // ---------- rendering ----------
  function setBody(html) {
    $('refundListBody').innerHTML = html;
  }

  function renderList(rows) {
    $('refundTitle').textContent = 'Refunded today';

    if (!rows.length) {
      $('refundListSub').textContent = '';
      setBody('<p class="ad-refund-empty">Nothing refunded today. A refund you make will be listed here.</p>');
      return;
    }

    const total = rows.reduce((s, r) => s + r.amount, 0);
    $('refundListSub').textContent = rows.length + (rows.length === 1 ? ' refund · ' : ' refunds · ') + peso(total);

    setBody(
      '<ul class="ad-refund-list">' +
      rows.map((r, i) =>
        '<li><button type="button" class="ad-refund-row" data-refund="' + i + '">' +
          '<span class="ad-refund-main"><b>' + esc(r.code) + '</b><span>' + esc(r.name) + '</span></span>' +
          '<span class="ad-refund-amount">' + peso(r.amount) + '</span>' +
          '<span class="ad-refund-time">' + esc(r.time) + '</span>' +
          '<span class="ad-refund-reason" title="' + esc(r.reason) + '">' + esc(r.reason) + '</span>' +
          '<span class="ad-refund-chev" aria-hidden="true">&rsaquo;</span>' +
        '</button></li>'
      ).join('') +
      '</ul>'
    );

    dialog.dataset.rows = JSON.stringify(rows);
  }

  function renderRecord(r) {
    $('refundTitle').textContent = 'Order ' + r.code;
    $('refundListSub').textContent = r.name + ' · ' + label(r.type);
    setBody(
      '<button type="button" class="ad-refund-back" id="refundBack">&larr; All refunds today</button>' +
      '<dl class="ad-refund-detail">' +
        '<div><dt>Order</dt><dd><b>' + esc(r.code) + '</b></dd></div>' +
        '<div><dt>Customer</dt><dd>' + esc(r.name) + '</dd></div>' +
        '<div><dt>Type</dt><dd>' + esc(label(r.type)) + '</dd></div>' +
        '<div><dt>Refunded at</dt><dd>' + esc(r.time) + '</dd></div>' +
        '<div><dt>Refunded by</dt><dd>' + esc(r.staff) + '</dd></div>' +
        '<div><dt>Amount</dt><dd class="ad-refund-amount">' + peso(r.amount) + '</dd></div>' +
        '<div class="is-wide"><dt>Reason</dt><dd>' + esc(r.reason) + '</dd></div>' +
      '</dl>'
    );
  }

  // ---------- click-through inside the dialog ----------
  $('refundListBody').addEventListener('click', (e) => {
    const back = e.target.closest('#refundBack');
    if (back) {
      renderList(JSON.parse(dialog.dataset.rows || '[]'));
      return;
    }

    const row = e.target.closest('[data-refund]');
    if (!row) return;
    const rows = JSON.parse(dialog.dataset.rows || '[]');
    const record = rows[Number(row.dataset.refund)];
    if (record) renderRecord(record);
  });

  // ---------- open (always fresh, so a just-made refund shows up) ----------
  async function openList() {
    if (!dialog.open) dialog.showModal();
    dialog.focus();
    $('refundTitle').textContent = 'Refunded today';
    $('refundListSub').textContent = '';
    setBody('<p class="ad-refund-empty">Loading refunds...</p>');

    try {
      const res = await fetch('/api/admin/refunds', { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('Could not load refunds.');
      renderList(await res.json());
    } catch (err) {
      $('refundListSub').textContent = '';
      setBody('<p class="ad-refund-empty">' + esc(err.message || 'Could not load refunds.') + '</p>');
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
      card.setAttribute('aria-label', 'Refunded today. Open the list of refunded orders.');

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