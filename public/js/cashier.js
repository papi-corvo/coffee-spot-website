(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const peso = (n) => '₱' + n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const checked = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
  
  // The backend returns prices in pesos, so we just multiply.
  const subtotal = (o) => o.items.reduce((s, i) => s + i.price * i.qty, 0);

  // Frontend uses 20% for preview. The backend will calculate the exact amount on payment.
  const DISCOUNT_RATE = { regular: 0, pwd: 0.20, senior: 0.20 }; 

  let orders = [];
  let tab = 'new';
  let current = null;
  let voidKind = 'void';

  // ---------- SESSION ----------
  // The top bar must show whoever is actually logged in, never a typed-in name.
  async function loadSession() {
    try {
      const res = await fetch('/api/auth/session');
      if (res.status === 401) {
        window.location.href = '/staff-login.html';
        return;
      }
      if (!res.ok) throw new Error('Could not read the session.');

      const { staff } = await res.json();

      // Admins have their own pages and never handle orders.
      if (staff && staff.role === 'admin') {
        window.location.href = '/admin';
        return;
      }
      const name = staff && staff.name ? staff.name : 'Staff';
      $('cxCashierName').textContent = name;
      window.COFFEE_SPOT_CASHIER = name; // receipt.js reads this
    } catch (err) {
      console.error(err);
      $('cxCashierName').textContent = 'Staff';
    }
  }

  // ---------- FETCHING FROM API ----------
  async function fetchOrders() {
    try {
      const res = await fetch('/api/orders');

      if (res.status === 401) {
        window.location.href = '/staff-login.html'; // Redirect to login if unauthorized
        return;
      }

      if (!res.ok) throw new Error('Failed to fetch orders');
      const data = await res.json();
      
      // Auto-switch tab if the current tab is empty but others have orders
      orders = data;
      
      // Update the currently selected order so the UI reflects backend changes
      if (current) {
        const updatedCurrent = orders.find(o => o.id === current.id);
        if (updatedCurrent) current = updatedCurrent;
        else current = null; // Order was deleted or no longer exists
      }
      
      renderQueue();
      renderOrder();
    } catch (err) {
      console.error(err);
    }
  }

  // Poll the server every 5 seconds for new orders
  setInterval(fetchOrders, 5000);

  // ---------- RENDERING ----------
  function renderQueue() {
    const box = $('cxQueueList');
    const list = orders.filter((o) => o.status === tab);
    box.replaceChildren();
    
    if (!list.length) {
      const p = document.createElement('p');
      p.className = 'cx-empty';
      p.textContent = 'No orders here.';
      box.append(p);
      return;
    }
    
    list.forEach((o) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cx-ticket';
      if (current && current.id === o.id) b.setAttribute('aria-current', 'true');
      // Payment channel, not order channel: a website order paid in cash at the
      // counter has a cashier on its payment, an online one has none.
      const tag = o.payment ? ` · ${o.cashier ? 'Counter' : 'Online'} · paid` : '';
      b.innerHTML = `<b>${esc(o.id)}</b> · ${esc(o.receiverName || 'No name')}.<small>${esc(o.type)} · ${o.items.length} item(s) · ${peso(subtotal(o))} · ${esc(o.time)}${tag}</small>`;
      b.addEventListener('click', () => selectOrder(o.id));
      box.append(b);
    });
  }

  function syncTabs() {
    document.querySelectorAll('.cx-tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.status === tab)));
  }
  
  document.querySelectorAll('.cx-tab').forEach((t) => t.addEventListener('click', () => {
    tab = t.dataset.status; syncTabs(); renderQueue();
  }));
  
    function resetCheckout(o) {
    const settled = o.status === 'done';

    // A paid order shows what was actually charged, not a fresh guess.
    const dType = settled && o.discount ? o.discount.type : 'regular';
    const dRadio = document.querySelector(`input[name="cxDiscount"][value="${dType}"]`);
    if (dRadio) { dRadio.checked = true; dRadio.dispatchEvent(new Event('change')); }

    $('cxDiscountId').value = settled && o.discount ? o.discount.id : '';
    $('cxDiscountName').value = settled && o.discount ? o.discount.name : '';

    const paidCash = settled && o.payment && o.payment.method === 'cash';
    const paidWallet = settled && o.payment && o.payment.method !== 'cash';
    $('cxCashIn').value = paidCash ? o.payment.cash : '';

    // o.payment.ref is the merchant ref (P-2026-000001). The customer's typed
    // wallet ref comes back separately as payment.customerRef. Rows saved before
    // this remodel have no customerRef, so reuse their ref when it is not a P- ref.
    const legacyRef = o.payment && o.payment.ref && !/^P-\d{4}-\d{6}$/.test(o.payment.ref) ? o.payment.ref : '';
    $('cxRefNo').value = paidWallet ? (o.payment.customerRef || legacyRef) : '';
    updateRefCount();

    const method = settled && o.payment ? o.payment.method : String(o.payPref).toLowerCase();
    const r = document.querySelector(`input[name="cxPayment"][value="${method}"]`);
    if (r) { r.checked = true; r.dispatchEvent(new Event('change')); }
  }

  function selectOrder(id) {
    current = orders.find((o) => o.id === id) || null;
    if (current) resetCheckout(current);
    renderOrder(); renderQueue();
  }

  const PAY_LABEL = { cash: 'Cash', gcash: 'GCash', maya: 'Maya' };
  // The pay button doubles as the closing action for a paid order, so keep the
  // label it had before we ever rewrite it.
  const PAY_BTN_LABEL = $('cxPayBtn').textContent;

  // The merchant row's value span has no id in the markup. Find it once by its
  // own label, give it an id, and stop this from depending on HTML edits.
  function merchantValueEl() {
    const found = $('cxPaidMerchant');
    if (found) return found;
    const block = $('cxPaidBlock');
    if (!block) return null;
    const label = [...block.querySelectorAll('*')]
      .find((n) => !n.children.length && /merchant\s*ref/i.test(n.textContent || ''));
    const rowEl = label ? label.parentElement : null;
    const value = rowEl ? rowEl.lastElementChild : null;
    if (value && value !== label) { value.id = 'cxPaidMerchant'; return value; }
    return null;
  }

  // Read-only summary shown instead of the payment fieldset once money is recorded.
  function renderPaid(o) {
    const p = o.payment || {};
    const refs = p.refs || [];
    const kind = (k) => refs.find((r) => (r.kind || r.ref_kind) === k) || null;
    // hydrate() sends refs as { provider, kind, value, status, environment }.
    const val = (r) => (r ? (r.ref_value || r.refValue || r.value || '') : '');
    const provider = kind('payment_request');
    const txn = kind('transaction');
    const txnValue = val(txn);
    const wallet = kind('wallet');
    const sandbox = refs.some((r) => (r.environment || '') === 'sandbox');
    const customerRef = p.customerRef || val(wallet);

    // The environment belongs to the payment, so it is tagged once, here.
    $('cxPaidMethod').textContent = (PAY_LABEL[p.method] || p.method || '-') + (sandbox ? ' · Sandbox' : '');
    // The merchant value span has no id yet in employeeView.html, and writing to
    // null froze the whole panel. Guard it until the id is added below.
    const merchantEl = merchantValueEl();
    // Sandbox is tagged once, on the provider transaction when we have one.
    if (merchantEl) merchantEl.textContent = p.ref || '-';
    $('cxPaidCustomer').textContent = customerRef || '-';
    $('cxPaidCustomerRow').hidden = !customerRef;
    // The employee quotes the merchant ref. HitPay's ids are long UUIDs that used
    // to wrap over two lines, so show a short form and keep the full one on hover.
    // Charge uuids are 36 characters and get shortened; MOCKREF_… is short enough
    // to read whole.
    const short = (s) => (s && s.length > 24 ? `${s.slice(0, 8)}…${s.slice(-4)}` : s);
    const providerRef = val(provider);
    $('cxPaidProvider').textContent = short(providerRef) || '-';
    $('cxPaidProvider').title = providerRef;
    $('cxPaidProviderRow').hidden = !provider;

    let txnRow = $('cxPaidTxnRow');
    if (!txnRow && $('cxPaidProviderRow')) {
      txnRow = document.createElement('div');
      txnRow.id = 'cxPaidTxnRow';
      txnRow.className = $('cxPaidProviderRow').className;
      txnRow.innerHTML = '<span style="flex:0 0 auto;white-space:nowrap">HitPay ref.</span>' +
                         '<span id="cxPaidTxn" style="word-break:break-all;text-align:right"></span>';
      $('cxPaidProviderRow').parentNode.insertBefore(txnRow, $('cxPaidProviderRow').nextSibling);
    }
    if (txnRow) {
      txnRow.hidden = !txnValue;
      $('cxPaidTxn').textContent = short(txnValue);
      $('cxPaidTxn').title = txnValue;
    }
  }

  function renderOrder() {
    const o = current, has = !!o;
    const paid = has && !!o.payment;
    const editable = has && o.status !== 'done' && !paid;

    $('cxEmptyState').hidden = has;
    ['cxItemsTable', 'cxOrderMeta', 'cxNoteBox', 'cxOrderStatus'].forEach((id) => { $(id).hidden = !has; });
    $('cxAddBar').hidden = !editable; // We will hide add item for now since DB doesn't support it via API yet
    $('cxAcceptRow').hidden = !(has && o.status === 'new');

    // A paid order has no money step left, so the same button closes it. Until
    // somebody accepts it there is nothing to close, so it is not offered.
    const closable = paid && (o.status === 'accepted' || o.status === 'ready');
    $('cxPayBtn').textContent = closable ? 'COMPLETE ORDER' : PAY_BTN_LABEL;
    $('cxPayBtn').disabled = closable ? false : (!editable || !o.items.length);
    $('cxVoidBtn').disabled = !editable;
    // Money already recorded: rejecting would leave a paid order cancelled with
    // no refund, so the button is closed off.
    $('cxRejectBtn').disabled = paid;
    // Void keeps its slot so the row never changes shape. On a paid order the same
    // button gives the money back instead of erasing the sale.
    const REFUND_WINDOW_MS = 60 * 60 * 1000;
    const paidAtRaw = (o.payment && (o.payment.paidAt || o.payment.paid_at)) || o.paidAt || o.paid_at || '';
    const paidMs = Date.parse(paidAtRaw);
    const refundOpen = paid && Number.isFinite(paidMs) && (Date.now() - paidMs) <= REFUND_WINDOW_MS;
    const refundable = refundOpen && !['voided', 'rejected'].includes(o.status);

    $('cxVoidBtn').textContent = paid ? (refundOpen ? 'Refund order' : 'Refund closed') : 'Void order';
    $('cxVoidBtn').disabled = refundable ? false : !(has && ['new', 'accepted', 'ready'].includes(o.status) && !paid);
    $('cxPrintBtn').disabled = !has || !paid;

    // Once money is recorded, the payment fieldset is replaced by a read-only
    // summary so nobody can take a second payment on the same order.
    // `hidden` alone loses to any display rule on these ids, so drive both
    // blocks explicitly and never leave the previous order's values behind.
    $('cxPaymentBlock').hidden = paid;
    $('cxPaymentBlock').style.display = paid ? 'none' : '';
    $('cxPaidBlock').hidden = !paid;
    $('cxPaidBlock').style.display = paid ? '' : 'none';
    if (paid) {
      renderPaid(o);
    } else {
      ['cxPaidMerchant', 'cxPaidMethod', 'cxPaidCustomer', 'cxPaidProvider'].forEach((id) => {
        const el = $(id);
        if (el) el.textContent = '';
      });
      $('cxPaidCustomerRow').hidden = true;
      $('cxPaidProviderRow').hidden = true;
    }

    // A settled order is read-only: discount, payment and cash come from the record.
    const locked = has && (o.status === 'done' || paid);
    document.querySelectorAll('input[name="cxDiscount"], input[name="cxPayment"], #cxDiscountId, #cxDiscountName, #cxCashIn, #cxRefNo')
      .forEach((el) => { el.disabled = locked; });

    // Team decision: the PWD / senior discount is for pickup orders only.
    // A paid order is already locked above; a delivery is locked for discounts
    // whether it is paid (online) or waiting for cash at the counter.
    const noDiscount = has && /^delivery$/i.test(o.type || '');
    if (noDiscount && !locked) {
      const reg = document.querySelector('input[name="cxDiscount"][value="regular"]');
      if (reg && !reg.checked) reg.checked = true;    // recalc() at the end of renderOrder repaints the totals
    }
    document.querySelectorAll('input[name="cxDiscount"]').forEach((el) => {
      el.disabled = locked || (noDiscount && el.value !== 'regular');
    });
    const discLegend = document.querySelector('.cx-discount legend');
    if (discLegend) discLegend.textContent = (noDiscount && !locked) ? 'Discount (pickup only)' : 'Discount';

    if (has) {
      $('cxOrderTitle').textContent = `Order ${o.id}`;
      $('cxOrderStatus').textContent = { new: 'New', accepted: 'Accepted', done: 'Done', voided: 'Voided', rejected: 'Rejected' }[o.status] || o.status;
      $('cxCustomer').textContent = o.receiverName || 'No name';
      $('cxOrderType').textContent = o.type;
      $('cxPayPref').textContent = o.payPref;
      $('cxReceived').textContent = o.time;
      $('cxOrderNote').value = o.note || '';
      $('cxOrderNote').disabled = !editable;
      
      $('cxItemsBody').innerHTML = o.items.map((it, i) => `
        <tr>
          <td>${esc(it.name)}</td>
          <td>${esc(it.size)}</td>
          <td>
            <div class="cx-stepper">
              <input value="${it.qty}" readonly aria-label="Quantity">
            </div>
          </td>
          <td class="cx-num">${peso(it.price)}</td>
          <td class="cx-num">${peso(it.price * it.qty)}</td>
          <td></td>
        </tr>`).join('');
    } else {
      $('cxOrderTitle').textContent = 'No order selected';
    }
    recalc();
  }

  $('cxOrderNote').addEventListener('input', (e) => { 
    if (current) { current.note = e.target.value; } // Local only for now
  });

  // ---------- TYPED INPUT RULES ----------
  const MAX_ID_DIGITS = 17;

  // ID number: digits only, 17 at most. A paste with letters drops the letters.
  const cleanId = (v) => String(v).replace(/\D/g, '').slice(0, MAX_ID_DIGITS);

  // Name on ID: letters and single spaces only.
  const cleanName = (v) => String(v)
    .replace(/[^\p{L} ]/gu, '')
    .replace(/ {2,}/g, ' ')
    .replace(/^ /, '')
    .slice(0, 60);

  // Cash received: digits, one dot, 2 decimals at most, 7 whole digits at most.
  const cleanCash = (v) => {
    const s = String(v).replace(/[^0-9.]/g, '');
    const [whole, ...rest] = s.split('.');
    return rest.length ? `${whole.slice(0, 7)}.${rest.join('').slice(0, 2)}` : whole.slice(0, 7);
  };

  $('cxDiscountId').addEventListener('input', (e) => {
    const clean = cleanId(e.target.value);
    if (clean !== e.target.value) e.target.value = clean;
  });

  $('cxDiscountName').addEventListener('input', (e) => {
    const clean = cleanName(e.target.value);
    if (clean !== e.target.value) e.target.value = clean;
  });

  // ---------- TOTALS ----------
  function totals() {
    // Paid orders use the numbers stored with the payment, so a reprint never
    // disagrees with the receipt - even if the discount settings changed since.
    if (current && current.status === 'done' && current.totals) {
      const { sub, disc, total } = current.totals;
      return { sub, disc, total };
    }
    const sub = current ? subtotal(current) : 0;
    const disc = Math.round(sub * DISCOUNT_RATE[checked('cxDiscount')] * 100) / 100;
    return { sub, disc, total: sub - disc };
  }

  function recalc() {
    const { sub, disc, total } = totals();
    const dEl = document.querySelector('input[name="cxDiscount"]:checked');
    const d = dEl ? dEl.value : 'regular';
    $('cxSubtotal').textContent = peso(sub);
    $('cxDiscountLabel').textContent = d === 'regular' ? 'Discount' : `${d === 'pwd' ? 'PWD' : 'Senior'} discount (20%)`;
    $('cxDiscountAmount').textContent = '−' + peso(disc);
    $('cxTotal').textContent = peso(total);
    $('cxIdFields').hidden = d === 'regular';

    const cash = Number($('cxCashIn').value) || 0;
    $('cxChange').textContent = peso(Math.max(0, cash - total));

    const steps = [...new Set([50, 100, 500, 1000].map((n) => Math.ceil(total / n) * n))].filter((v) => v >= total && v > 0);
    $('cxQuickCash').innerHTML = steps.map((v) => `<button type="button" data-cash="${v}">${peso(v)}</button>`).join('');
  }

  document.querySelectorAll('input[name="cxDiscount"]').forEach((r) => r.addEventListener('change', recalc));
  $('cxCashIn').addEventListener('input', (e) => {
    const clean = cleanCash(e.target.value);
    if (clean !== e.target.value) e.target.value = clean;
    recalc();
  });
  $('cxQuickCash').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cash]');
    if (b) { $('cxCashIn').value = b.dataset.cash; recalc(); }
  });
  
  document.querySelectorAll('input[name="cxPayment"]').forEach((r) => r.addEventListener('change', () => {
    const cash = checked('cxPayment') === 'cash';
    $('cxCashFields').hidden = !cash;
    $('cxRefField').hidden = cash;
  }));

  // ---------- PAYMENT REFERENCE (digits only, 13 digits) ----------
  const REF_LEN = 13;

  function updateRefCount() {
    const n = $('cxRefNo').value.length;
    const el = $('cxRefCount');
    el.textContent = `${n}/${REF_LEN}`;
    el.classList.toggle('is-ok', n === REF_LEN);
  }

  $('cxRefNo').addEventListener('input', () => {
    const clean = $('cxRefNo').value.replace(/\D+/g, '').slice(0, REF_LEN);
    if (clean !== $('cxRefNo').value) $('cxRefNo').value = clean;
    updateRefCount();
  });

  // ---------- ACTIONS (ACCEPT, VOID, PAY) ----------
  
  // ACCEPT
  $('cxAcceptBtn').addEventListener('click', async () => {
    if (!current) return;
    try {
      const res = await fetch(`/api/orders/${current.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'accepted' })
      });
      if (!res.ok) throw new Error((await res.json()).error);
      tab = 'accepted'; syncTabs(); fetchOrders();
    } catch (e) { alert(e.message); }
  });

  // VOID / REJECT
    // The dialog body is shared by void, reject and refund. Only the title, the
  // one-line note and the confirm button change, so nothing has to be rebuilt.
  function openVoid(kind) {
    voidKind = kind;
    const refund = kind === 'refund';
    const dlg = $('cxVoidDialog');

    $('cxVoidTitle').textContent = refund ? 'Refund order' : kind === 'reject' ? 'Reject order' : 'Void order';

    let note = dlg.querySelector('.cx-dialog-note');
    if (!note) {
      note = document.createElement('p');
      note.className = 'cx-dialog-note';
      $('cxVoidTitle').insertAdjacentElement('afterend', note);
    }
    const amount = current && current.totals ? current.totals.total : (current ? subtotal(current) : 0);
    note.textContent = refund
      ? `Full refund of ${peso(amount)}${current ? ` on ${current.id}` : ''}. This voids the order and stamps the receipt VOID.`
      : '';
    note.hidden = !refund;

    const [keepBtn, confirmBtn] = dlg.querySelectorAll('.cx-dialog-actions button');
    if (keepBtn) keepBtn.textContent = 'Keep order';
    if (confirmBtn) confirmBtn.textContent = refund ? 'Refund' : 'Confirm';

    dlg.showModal();
  }
  $('cxRejectBtn').addEventListener('click', () => openVoid('reject'));
  $('cxVoidBtn').addEventListener('click', () => openVoid(current && current.payment ? 'refund' : 'void'));
  
  $('cxVoidDialog').addEventListener('close', async () => {
    const ok = $('cxVoidDialog').returnValue === 'confirm';
    $('cxVoidDialog').returnValue = '';
    if (!ok || !current) return;
    
    if (voidKind === 'refund') {
      try {
        const res = await fetch(`/api/orders/${current.id}/refund`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: $('cxVoidReason').value || 'No reason provided' })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        alert(`Refunded ${peso(data.refund.amount)}. The owner sees this in Admin → Overview.`);
        current = null; renderOrder(); fetchOrders();
      } catch (e) { alert(e.message); }
      return;
    }

    const status = voidKind === 'reject' ? 'rejected' : 'voided';
    try {
      const res = await fetch(`/api/orders/${current.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, reason: $('cxVoidReason').value || 'No reason provided' })
      });
      if (!res.ok) throw new Error((await res.json()).error);
      current = null; renderOrder(); fetchOrders();
    } catch (e) { alert(e.message); }
  });

  // PAYMENT
  $('cxPayBtn').addEventListener('click', async () => {
    if (!current) return;
    // Already paid: the button closes the order instead of taking money.
    if (current.payment) {
      if (current.status !== 'accepted' && current.status !== 'ready') return;
      try {
        const res = await fetch(`/api/orders/${current.id}/complete`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        tab = 'done'; syncTabs();
        await fetchOrders();
      } catch (e) { alert(e.message); }
      return;
    }
    const d = checked('cxDiscount'), method = checked('cxPayment'), t = totals();
    
    if (d !== 'regular' && !$('cxDiscountId').value.trim()) return alert("Enter the customer's ID number for the discount.");
    if (method === 'cash' && (Number($('cxCashIn').value) || 0) < t.total) return alert('Cash received is less than the total.');
    if (method !== 'cash') {
      const ref = $('cxRefNo').value.trim();
      if (!ref) return alert('Enter the payment reference number.');
      if (!/^\d{13}$/.test(ref)) return alert('The reference number must be exactly 13 digits.');
    }

    try {
      const res = await fetch(`/api/orders/${current.id}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: method,
          tenderedCentavos: Math.round((Number($('cxCashIn').value) || 0) * 100), // convert to centavos
          walletRef: method === 'cash' ? '' : $('cxRefNo').value.trim(),
          discountType: d,
          discountId: d === 'regular' ? '' : $('cxDiscountId').value.trim(),
          discountName: d === 'regular' ? '' : $('cxDiscountName').value.trim()
        })
      });
      
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      
      // 1. Pull the saved order back: it now carries payment.ref, customerRef and refs
      await fetchOrders();

      // 2. Show the receipt from the stored record, not the request we just sent
      window.CoffeeSpotReceipt.showModal(current || data, method);

      // 3. renderOrder() unlocks the print button once payment exists
    } catch (e) {
      alert("Payment Failed: " + e.message);
    }
  });

  $('cxPrintBtn').addEventListener('click', () => {
    if (!current) return alert('Please select an order first.');
    if (!current.payment) return alert('Record the payment first, then print.');
    window.CoffeeSpotReceipt.showModal(current);
  });

  // Startup
  loadSession();
  syncTabs(); 
  fetchOrders();
})();