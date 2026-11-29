/* =====================================================================
   COFFEE SPOT RECEIPT — receipt.js
   ===================================================================== */
(() => {
  'use strict';

  const BUSINESS = {
    name: 'Coffee Spot',
    address: '2124 Tayabas - Lucena Road, Lucena City',
    phone: '',                       
    tin: '000-000-000-000',          
    website: '',
  };
    // Set by cashier.js from the login session. Falls back to a neutral label.
  const cashierName = () => (typeof window.COFFEE_SPOT_CASHIER === 'string' && window.COFFEE_SPOT_CASHIER.trim()) || 'Cashier';
  // The person at the counter is whoever is logged in, so their name is what the
  // receipt carries - whether the order came from the website or the till.
  // The name on a receipt is the staff member who accepted the order, or the one
  // who took the payment if it was settled without an explicit accept. It is
  // never the person doing the reprint.
  const cashierLabel = (o) => o.acceptedBy || o.cashier || cashierName();       
  const VAT_REGISTERED = false;      
  const VAT_RATE = 0.12;
  const FOOTER_NOTE = 'Thank you! Come again.';

  const peso = (n) => '₱' + Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const row = (l, r, cls = '') => `<div class="csr-row ${cls}"><span>${l}</span><span>${r}</span></div>`;
  const METHOD = { cash: 'Cash', gcash: 'GCash', maya: 'Maya' };
  const DISCOUNT = { pwd: 'PWD discount (20%)', senior: 'Senior discount (20%)' };

  function amounts(o) {
    if (o.totals) return o.totals;                       
    const sub = o.items.reduce((s, i) => s + i.price * i.qty, 0);
    return { sub, disc: 0, total: sub };                 
  }

  // ==========================================
  // 1. THERMAL PRINT BUILD LOGIC (Restored)
  // ==========================================
  function build(o) {
    // An online order is paid as soon as a payment row exists, even though it
    // stays at new/accepted. Only legacy counter rows rely on the status.
    const paid = !!o.payment || o.status === 'done';
    const t = amounts(o);
    const when = new Date(o.paidAt || Date.now());
    const dateStr = when.toLocaleString('en-PH', { year: 'numeric', month: 'short', day: '2-digit', hour: 'numeric', minute: '2-digit' });
    const name = o.receiverName || o.customer || 'No name';
    const a = o.address;

    const items = o.items.map((i) => `
      <div class="csr-item">
        <div>${esc(i.name)}</div>
        ${row(`${i.qty} x ${peso(i.price)} <span class="csr-muted">(${esc(i.size)})</span>`, peso(i.price * i.qty))}
      </div>`).join('');

    const discount = (paid && o.discount && o.discount.type !== 'regular') ? `
      ${row(DISCOUNT[o.discount.type] || 'Discount', '-' + peso(t.disc))}
      <div class="csr-muted csr-small">ID: ${esc(o.discount.id)}${o.discount.name ? ' · ' + esc(o.discount.name) : ''}</div>` : '';

    let vat = '';
    if (VAT_REGISTERED && paid) {
      const vatable = t.total / (1 + VAT_RATE);
      vat = `<hr>
        ${row('VATable sales', peso(vatable))}
        ${row('VAT (12%)', peso(t.total - vatable))}
        ${row('VAT-exempt', peso(0))}
        ${row('Zero-rated', peso(0))}`;
    }

    let payment = '';
    if (paid && o.payment) {
      const p = o.payment;
      const payRefs = p.refs || [];
      const sandbox = payRefs.some((r) => (r.environment || '') === 'sandbox');
      const txnRef = ((payRefs.find((r) => (r.kind || r.ref_kind) === 'transaction') || {}).value || '');
      payment = `<hr>
        ${row('Paid via', esc(METHOD[p.method] || p.method) + (sandbox ? ' · Sandbox' : ''))}
        ${p.method === 'cash'
          ? row('Cash received', peso(p.cash)) + row('Change', peso(Math.max(0, p.cash - t.total)))
          : row('Reference no.', esc(p.ref || '—')) +
            (txnRef ? row('HitPay ref.', esc(txnRef)) : '') +
            (p.customerRef ? row('Customer ref.', esc(p.customerRef)) : '')}`;
    }

    const delivery = (o.type === 'Delivery' && a) ? `
      <hr>
      <div class="csr-small">
        <div>Deliver to: ${esc(a.fullName)}${a.phone ? ' · ' + esc(a.phone) : ''}</div>
        <div>${esc(a.street)}, ${esc(a.barangay)}, ${esc(a.city)}</div>
        ${a.notes ? `<div class="csr-muted">Note: ${esc(a.notes)}</div>` : ''}
      </div>` : '';

    return `
      <div class="csr-center">
        <div class="csr-biz">${esc(BUSINESS.name)}</div>
        <div>${esc(BUSINESS.address)}</div>
        ${BUSINESS.phone ? `<div>${esc(BUSINESS.phone)}</div>` : ''}
        <div class="csr-muted">TIN: ${esc(BUSINESS.tin)}</div>
        <div class="csr-title">${paid ? 'RECEIPT' : 'ORDER SLIP — UNPAID'}</div>
      </div>
      <hr>
      ${paid && o.receiptNo ? row('Receipt no.', esc(o.receiptNo)) : ''}
      ${row('Order no.', esc(o.id))}
      ${row('Date', esc(dateStr))}
      ${row('Order type', esc(o.type))}
      ${row('Channel', 'Website')}
      ${row('Cashier', esc(cashierLabel(o)))}
      ${row('Name', esc(name))}
      ${delivery}
      <hr>
      ${items}
      ${o.note ? `<div class="csr-muted csr-small">Note: ${esc(o.note)}</div>` : ''}
      <hr>
      ${row('Subtotal', peso(t.sub))}
      ${discount}
      ${row('TOTAL', peso(t.total), 'csr-total')}
      ${vat}
      ${payment}
      <hr>
      <div class="csr-center">
        <div>${esc(FOOTER_NOTE)}</div>
        ${BUSINESS.website ? `<div class="csr-muted">${esc(BUSINESS.website)}</div>` : ''}
        ${paid ? '' : '<div class="csr-muted csr-small">Not a proof of payment.</div>'}
      </div>`;
  }

  function print(o) {
    if (!o) return;
    let el = document.getElementById('csReceipt');
    if (!el) {
      el = document.createElement('div');
      el.id = 'csReceipt';
      el.setAttribute('aria-hidden', 'true');
      document.body.append(el);
    }
    el.innerHTML = build(o);
    window.print();
  }

  // ==========================================
  // 2. GCASH-STYLE MODAL LOGIC
  // ==========================================
  function showModal(o, payMethodOverride) {
    if (!o) return;
    window.currentReceiptOrder = o; // Save for the print button
    
    const t = amounts(o);
    const when = new Date(o.paidAt || Date.now());

    // Populate Meta
    document.getElementById('rcpNo').textContent = o.receiptNo || 'N/A';
    document.getElementById('rcpOrderCode').textContent = o.id;
    document.getElementById('rcpDate').textContent = when.toLocaleString('en-PH');
    document.getElementById('rcpCashier').textContent = cashierLabel(o);

    // Populate Items
    document.getElementById('rcpItems').innerHTML = o.items.map(i => `
      <div class="rcp-item">
        <span class="rcp-item-qty">${i.qty}x</span>
        <span class="rcp-item-name">${esc(i.name)} (${esc(i.size)})</span>
        <span>${peso(i.price * i.qty)}</span>
      </div>
    `).join('');

    // Populate Totals
    document.getElementById('rcpSubtotal').textContent = peso(t.sub);
    const dRow = document.getElementById('rcpDiscount');
    dRow.textContent = '-' + peso(t.disc);
    if (dRow.parentElement) dRow.parentElement.style.display = t.disc > 0 ? '' : 'none';

    // Name the discount and show the ID, the same as the thermal print does.
    const dType = o.discount && o.discount.type ? o.discount.type : 'regular';
    document.getElementById('rcpDiscountLabel').textContent = DISCOUNT[dType] || 'Discount';

    const dIdRow = document.getElementById('rcpDiscountIdRow');
    if (dType !== 'regular' && o.discount) {
      document.getElementById('rcpDiscountId').textContent =
        o.discount.id + (o.discount.name ? ' · ' + o.discount.name : '');
      dIdRow.style.display = 'flex';
    } else {
      document.getElementById('rcpDiscountId').textContent = '';
      dIdRow.style.display = 'none';
    }
    document.getElementById('rcpTotal').textContent = peso(t.total);

    // Populate Payment
    if (o.payment) {
      const methodUsed = payMethodOverride || o.payment.method;
      // The environment belongs to the payment, so it is tagged once, here - the
      // same place the printed slip and the cashier panel put it.
      const isSandbox = (o.payment.refs || []).some((r) => (r.environment || '') === 'sandbox');
      document.getElementById('rcpPaymentMethod').textContent =
        (METHOD[methodUsed] || methodUsed).toUpperCase() + (isSandbox ? ' · Sandbox' : '');
      
      const cashRow = document.getElementById('rcpCashRow');
      const changeRow = document.getElementById('rcpChangeRow');

      const refRow = document.getElementById('rcpRefRow');

      if (methodUsed === 'cash') {
        document.getElementById('rcpCash').textContent = peso(o.payment.cash);
        document.getElementById('rcpChange').textContent = peso(Math.max(0, o.payment.cash - t.total));
        cashRow.style.display = 'flex';
        changeRow.style.display = 'flex';
        refRow.style.display = 'none';
        const cashTxnRow = document.getElementById('rcpTxnRow');
        if (cashTxnRow) cashTxnRow.style.display = 'none';
      } else {
        cashRow.style.display = 'none';
        changeRow.style.display = 'none';
        const refs = o.payment.refs || [];
        const sandbox = refs.some((r) => (r.environment || '') === 'sandbox');
        const txn = refs.find((r) => (r.kind || r.ref_kind) === 'transaction');
        const txnValue = txn ? String(txn.value || txn.ref_value || '') : '';
        const ref = String(o.payment.ref || '').trim();
        // Sandbox is tagged once: on the provider transaction when we have one,
        // otherwise on our own reference (sales recorded before we captured it).
        document.getElementById('rcpRef').textContent = ref;
        refRow.style.display = ref ? 'flex' : 'none';

        let txnRow = document.getElementById('rcpTxnRow');
        if (!txnRow && refRow && refRow.parentNode) {
          txnRow = document.createElement('div');
          txnRow.id = 'rcpTxnRow';
          txnRow.className = refRow.className;
          txnRow.innerHTML = '<span style="flex:0 0 auto;white-space:nowrap;margin-right:12px">HitPay ref.</span>' +
                             '<span id="rcpTxn" style="word-break:break-all;text-align:right"></span>';
          refRow.parentNode.insertBefore(txnRow, refRow.nextSibling);
        }
        if (txnRow) {
          txnRow.style.display = txnValue ? 'flex' : 'none';
          const txnEl = document.getElementById('rcpTxn');
          if (txnEl) txnEl.textContent = txnValue;
        }
      }
    }

    document.getElementById('receiptOverlay').hidden = false;
    document.getElementById('receiptModal').hidden = false;
  }

  function hideModal() {
    document.getElementById('receiptOverlay').hidden = true;
    document.getElementById('receiptModal').hidden = true;
  }

  // Expose functions
  window.CoffeeSpotReceipt = { build, print, showModal, hideModal };

  // Listeners
  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('rcpCloseBtn')?.addEventListener('click', hideModal);
    document.getElementById('receiptOverlay')?.addEventListener('click', hideModal);
    
    document.getElementById('rcpPrintBtn')?.addEventListener('click', () => {
      if (window.currentReceiptOrder) {
        print(window.currentReceiptOrder);
      }
    });
    
    document.getElementById('rcpDownloadBtn')?.addEventListener('click', () => {
      const captureArea = document.getElementById('receiptCaptureArea');
      if (!captureArea || typeof html2canvas === 'undefined') return;
      
      html2canvas(captureArea).then(canvas => {
        const link = document.createElement('a');
        link.download = `Receipt-${document.getElementById('rcpOrderCode').textContent}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
      });
    });
  });

})();

// Lookup logic (keep as is)
(() => {
  const form = document.getElementById('cxLookupForm');
  if(!form) return;
  const input = document.getElementById('cxLookupInput');
  const btn = document.getElementById('cxLookupBtn');
  const out = document.getElementById('cxLookupResult');
  const go = async () => {
    const ref = input.value.trim();
    if (!ref) { out.textContent = 'Enter an order or receipt number.'; return; }
    out.textContent = 'Looking up…';
    try {
      const o = await CoffeeSpotAPI.receipt(ref);
      if (!o) { out.textContent = 'No order found for “' + ref + '”.'; return; }
      out.innerHTML = `Found <b>${o.id}</b> · ${o.status} ·
        <button type="button" class="cx-btn" id="cxReprint">Print receipt</button>`;
      document.getElementById('cxReprint').addEventListener('click', () => CoffeeSpotReceipt.print(o));
    } catch (e) { out.textContent = 'Lookup failed: ' + e.message; }
  };
  btn.addEventListener('click', go);
  form.addEventListener('submit', (e) => { e.preventDefault(); go(); });
})();