(() => {
  'use strict';

  const MAX_PRICE = 10000; 

  const $ = (id) => document.getElementById(id);
  const peso = (n) => '₱' + Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let ME = 0;
  const CATS = { coffee: 'Coffee', soda: 'Italian soda', tea: 'Tea', pastries: 'Pastries', food: 'Food' };
  const STATUS = { active: 'Active', inactive: 'Inactive' };

  async function send(url, method, body) {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  const api = {
    stats: async () => { const res = await fetch('/api/admin/stats'); if (!res.ok) throw new Error('Failed'); return await res.json(); },
    employees: async () => { const res = await fetch('/api/admin/employees'); if (!res.ok) throw new Error('Failed'); return await res.json(); },
    menu: async () => { const res = await fetch('/api/admin/menu'); if (!res.ok) throw new Error('Failed'); return await res.json(); },
    lockouts: async () => { const res = await fetch('/api/admin/lockouts'); if (!res.ok) throw new Error('Failed'); return await res.json(); },
    unlock: async (key) => {
      const res = await fetch('/api/admin/lockouts/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key })
      });
      if (!res.ok) throw new Error('Failed to unlock');
      return await res.json();
    },
    registerEmployee: (payload) => send('/api/admin/employees', 'POST', payload),
    updateEmployee: (id, patch) => send(`/api/admin/employees/${id}`, 'PATCH', patch),
    resetCredentials: (id) => send(`/api/admin/employees/${id}/credentials`, 'POST', {}),
    updateMenuItem: async (slug, patch) => {
      const res = await fetch(`/api/admin/menu/${slug}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      if (!res.ok) throw new Error('Failed to update menu item');
      return await res.json();
    },
    updateVariants: async (slug, variants) => {
      const res = await fetch(`/api/admin/menu/${slug}/variants`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ variants }) });
      if (!res.ok) throw new Error('Failed to update variants');
      return await res.json();
    },
    addMenuItem: async (payload) => {
      const res = await fetch('/api/admin/menu', { 
        method: 'POST', 
        headers: { 'Content-Type': 'application/json' }, 
        body: JSON.stringify(payload) 
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to add menu item');
      }
      return await res.json();
    },
    deleteMenuItem: async (slug) => {
      const res = await fetch(`/api/admin/menu/${slug}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to remove menu item');
      }
      return await res.json();
    },
  };

  let toastTimer;
  function toast(msg) {
    const isVariantOpen = $('variantDialog')?.open;
    const isConfirmOpen = $('menuConfirmDialog')?.open;
    const isAddItemOpen = $('addItemDialog')?.open; // NEW

    let t;
    if (isVariantOpen) t = $('variantToast');
    else if (isConfirmOpen) t = $('confirmToast');
    else if (isAddItemOpen) t = $('addItemToast'); // NEW
    else t = $('adToast');
    
    if (!t) return;
    
    t.textContent = msg;
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('is-on'), 2600);
  }

  // ---------- REFUND RECORD ----------
  // A refunded row in Recent orders opens its record: why, when, and by whom.
  // Delegated once on the document, so re-rendering the table never stacks handlers.
  document.addEventListener('click', (e) => {
    const row = e.target.closest('#adOrders tbody tr');
    if (!row) return;
    const badge = row.querySelector('.ad-badge');
    const state = String((badge && (badge.dataset.s || badge.textContent)) || '').trim().toLowerCase();
    if (state !== 'refunded') return;
    const code = row.querySelector('b');
    if (code) openRefund(code.textContent.trim());
  });

  async function openRefund(code) {
    const dlg = $('refundDialog');
    if (!dlg || !code) return;
    try {
      const res = await fetch(`/api/admin/refunds/${encodeURIComponent(code)}`, { headers: { Accept: 'application/json' } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not read that refund.');

      $('refundTitle').textContent = `Order ${data.code}`;
      $('refundSub').textContent = `${data.customer} \u00b7 ${data.type}`;
      $('refundAmount').textContent = peso(data.amount);
      $('refundReason').textContent = data.reason;
      $('refundStaff').textContent = data.staff || 'Not recorded';
      $('refundMethod').textContent = data.method || '\u2014';
      $('refundDate').textContent = data.date;
      $('refundTime').textContent = data.time;
      $('refundPaid').textContent = data.paidDate ? `${data.paidDate}, ${data.paidTime}` : '\u2014';
      $('refundRef').textContent = data.merchantRef || '\u2014';

      $('refundClose').onclick = () => dlg.close();
      dlg.showModal();
    } catch (err) {
      alert(err.message);
    }
  }

  function renderOverview(d) {
    // Straight from the server: the last bar is a date bucket, not "today".
    const today = d.salesToday || 0;
    const yesterday = d.week[d.week.length - 2]?.[1] || 0;
    const delta = yesterday ? Math.round(((today - yesterday) / yesterday) * 100) : 0;
    $('adStats').innerHTML = [
      ['Sales today', peso(today), `${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)}% vs yesterday`],
      ['Orders today', d.ordersToday, 'All channels'],
      ['Average order', peso(d.ordersToday ? (today / d.ordersToday) : 0), 'Per order'],
      ['Open orders', d.openOrders || 0, 'New, accepted or ready'],
      ['Refunded today', peso(d.refundedToday || 0), `${d.refundCount || 0} refund(s)`],
    ].map(([l, v, n]) => `<article class="ad-card ad-stat"><span>${l}</span><strong>${v}</strong><small>${n}</small></article>`).join('');

    const max = Math.max(...d.week.map((w) => w[1]), 1);
    $('adBars').innerHTML = d.week.map(([day, v]) =>
      `<div class="ad-bar" title="${day}: ${peso(v)}"><i style="height:${Math.max((v / max) * 100, 3)}%"></i><span>${day}</span></div>`).join('');

    $('adTopItems').innerHTML = d.top.map(([n, c]) =>
      `<li><span>${esc(n)}</span><b>${c}</b><i style="width:${(c / d.top[0][1]) * 100}%"></i></li>`).join('');

    $('adOrders').innerHTML = '<thead><tr><th>Order</th><th>Name</th><th>Type</th><th>Time</th><th class="ad-num">Total</th><th>Status</th></tr></thead><tbody>' +
      d.orders.map((o) => `<tr><td><b>${esc(o.id)}</b></td><td>${esc(o.name)}</td><td>${esc(o.type)}</td><td>${esc(o.time)}</td>` +
        `<td class="ad-num">${peso(o.total)}</td><td><span class="ad-badge" data-s="${o.status}">${esc(o.status)}</span></td></tr>`).join('') + '</tbody>';
  }

    let employees = [];
  const empActive = (e) => e.active !== false && e.status !== 'inactive';
  const empLogin = (e) => (e.role === 'admin' ? (e.email || '—') : (e.employeeCode || e.employee_code || '—'));

  function renderEmployees() {
    const q = ($('empSearch').value || '').trim().toLowerCase();
    const rows = employees.filter((e) => !q || [e.name, e.email, e.employeeCode, e.employee_code]
      .some((v) => String(v || '').toLowerCase().includes(q)));

    $('adEmployees').innerHTML = '<thead><tr><th>Employee</th><th>Login</th><th>Role</th><th>Status</th><th class="ad-num">Actions</th></tr></thead><tbody>' +
      (rows.map((e) => {
        const me = e.id === ME;
        const active = empActive(e);
        return `<tr>
          <td><b>${esc(e.name)}</b>${me ? ' <span class="emp-tag">you</span>' : ''}</td>
          <td><span class="emp-login" title="${esc(empLogin(e))}">${esc(empLogin(e))}</span></td>
          <td><span class="ad-badge" data-role="${esc(e.role)}">${e.role === 'admin' ? 'Admin' : 'Cashier'}</span></td>
          <td><span class="ad-badge" data-s="${active ? 'active' : 'inactive'}">${STATUS[active ? 'active' : 'inactive']}</span></td>
          <td class="ad-num"><div class="emp-actions">
            <button class="ad-btn ad-sm" type="button" data-edit="${e.id}">Edit</button>
            <button class="ad-btn ad-sm" type="button" data-cred="${e.id}">New login</button>
            <label class="ad-switch" title="${active ? 'Deactivate' : 'Reactivate'}">
              <input type="checkbox" data-toggle="${e.id}" ${active ? 'checked' : ''} ${me ? 'disabled' : ''} aria-label="${active ? 'Deactivate' : 'Reactivate'} ${esc(e.name)}">
              <span></span>
            </label>
          </div></td>
        </tr>`;
      }).join('') || '<tr><td colspan="5" class="ad-empty">No employees found.</td></tr>') + '</tbody>';
  }

  function confirmEmployee(title, message, okLabel) {
    $('empConfirmTitle').textContent = title;
    $('empConfirmMessage').innerHTML = message;
    $('empConfirmOk').textContent = okLabel;
    $('empConfirmDialog').showModal();
    return new Promise((resolve) => {
      const done = (value) => {
        $('empConfirmDialog').close();
        $('empConfirmOk').onclick = null;
        $('empConfirmCancel').onclick = null;
        resolve(value);
      };
      $('empConfirmOk').onclick = () => done(true);
      $('empConfirmCancel').onclick = () => done(false);
      $('empConfirmDialog').addEventListener('cancel', () => done(false), { once: true });
    });
  }

  $('empSearch').addEventListener('input', renderEmployees);

  $('adEmployees').addEventListener('change', async (e) => {
    const box = e.target.closest('[data-toggle]');
    if (!box) return;
    const emp = employees.find((x) => x.id === Number(box.dataset.toggle));
    if (!emp) return;
    const next = box.checked;
    box.checked = !next;
    const ok = await confirmEmployee(
      next ? 'Reactivate employee' : 'Deactivate employee',
      next
        ? `Let <strong>${esc(emp.name)}</strong> log in again?`
        : `Block <strong>${esc(emp.name)}</strong> from logging in? Their past orders and records stay exactly as they are.`,
      next ? 'Yes, reactivate' : 'Yes, deactivate'
    );
    if (!ok) return;
    box.checked = next;
    try {
      await api.updateEmployee(emp.id, { active: next });
      employees = await api.employees();
      renderEmployees();
      toast(next ? `${emp.name} can log in again` : `${emp.name} deactivated`);
    } catch (err) {
      toast(err.message || 'Could not update that employee');
      renderEmployees();
    }
  });

  $('adEmployees').addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-edit]');
    if (editBtn) return openEmployeeDialog(Number(editBtn.dataset.edit));
    const credBtn = e.target.closest('[data-cred]');
    if (credBtn) return replaceCredentials(Number(credBtn.dataset.cred));
  });

  const NAME_RULE = /^\p{L}[\p{L}\p{M} .'-]{1,59}$/u;
  const EMAIL_RULE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  // Size labels mirror src/routes/admin.js: letters, digits, space, - . ' / + , at least one letter.
  const SIZE_CHARS = /[^A-Za-z0-9 \-.'\/+()]/g;
  const SIZE_STRIP = /[^A-Za-z0-9 \-.'\/+()]/g;
  const SIZE_RULE  = /^(?=.*[A-Za-z])[A-Za-z0-9 \-.'\/+()]{1,20}$/;
  // Item name and description: letters and spaces only — the server enforces exactly this.
  const ITEM_NAME_RULE = /^\p{L}[\p{L}\p{M} ]{0,58}\p{L}$/u;
  const ITEM_DESC_RULE = /^\p{L}[\p{L}\p{M} ]{0,198}\p{L}$/u;
  // Group names keep . ' - because existing groups use them ("Milk-Based Frappe").
  const GROUP_NAME_RULE = /^\p{L}[\p{L}\p{M} -]{0,59}$/u;
  let editingId = null;
  let editingRole = null;

  function syncEmployeeForm() {
    const role = $('empRole').value;
    const isAdmin = role === 'admin';
    $('empEmailField').hidden = !isAdmin;
    document.querySelectorAll('.emp-role').forEach((b) => {
      const on = b.dataset.role === role;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });

    // Editing someone and changing their role replaces their login, so say so first.
    const roleChanged = !!(editingId && editingRole && role !== editingRole);
    $('empRoleWarning').hidden = !roleChanged;
    if (roleChanged) {
      $('empRoleWarning').textContent = isAdmin
        ? 'Role change: this issues a new admin email login and password. The password is shown once, right after you save.'
        : 'Role change: this issues a new employee code and PIN. They are shown once, right after you save.';
    }
    $('empHint').textContent = isAdmin
      ? 'Admins log in with this email and a generated password. The password is shown once on the next screen.'
      : 'Cashiers log in with an employee code and a 6-digit PIN. The code and PIN are shown once on the next screen.';
  }

  function openEmployeeDialog(id) {
    editingId = id || null;
    const emp = id ? employees.find((x) => x.id === id) : null;
    $('empForm').reset();
    $('empError').textContent = '';
    $('empDialogTitle').textContent = emp ? 'Edit employee' : 'Register employee';
    $('empDialogSub').textContent = emp
      ? 'Update details. Changing the role issues a new login.'
      : 'Create a login for a new team member.';
    $('empSave').textContent = emp ? 'Save changes' : 'Create employee';
    $('empName').value = emp ? emp.name : '';
    $('empRole').value = emp ? emp.role : 'cashier';
    $('empEmail').value = emp ? (emp.email || '') : '';
    editingRole = emp ? emp.role : null;
    syncEmployeeForm();
    $('empDialog').showModal();
    $('empName').focus();
  }

  $('empRole').addEventListener('change', syncEmployeeForm);

  // Type-time restriction for both roles: only the characters NAME_RULE accepts.
  // A blocked key does nothing, so the field cannot hold a bad name at Save.
  const NAME_TYPING = /[^\p{L}\p{M} .'-]/gu;
  const cleanName = (s) => s
    .replace(NAME_TYPING, '')     // no digits, no symbols typed by mistake
    .replace(/\s{2,}/g, ' ')      // one space between words
    .replace(/^[^\p{L}]+/u, '');  // a name always starts with a letter
  // Clean a field in place and keep the cursor where the user left it.
  function restrictField(box, cleanFn) {
    const before = box.value;
    const at = box.selectionStart === null ? before.length : box.selectionStart;
    const after = cleanFn(before);
    if (after === before) return;
    box.value = after;
    const pos = Math.min(after.length, cleanFn(before.slice(0, at)).length);
    box.setSelectionRange(pos, pos);
  }

  $('empName').addEventListener('input', () => restrictField($('empName'), cleanName));

  // Admin email: no spaces, only the characters an address can hold, lower case.
  const cleanEmail = (s) => s
    .replace(/\s+/g, '')
    .replace(/[^a-z0-9.@_+-]/gi, '')
    .toLowerCase();
  $('empEmail').addEventListener('input', () => restrictField($('empEmail'), cleanEmail));

    // role cards drive the hidden <select>, so the old logic keeps working
  document.querySelector('.emp-roles').addEventListener('click', (e) => {
    const card = e.target.closest('.emp-role');
    if (!card) return;
    $('empRole').value = card.dataset.role;
    $('empRole').dispatchEvent(new Event('change'));
  });

  // Enter inside a text field saves instead of closing the dialog (see recommendations)
  $('empDialog').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('#empName, #empEmail')) {
      e.preventDefault();
      $('empSave').click();
    }
  });
  $('empAdd').addEventListener('click', () => openEmployeeDialog(null));
  $('empCancel').addEventListener('click', () => $('empDialog').close());
  $('empForm').addEventListener('keydown', (e) => {          // Enter in a text box = Save (it used to act as Cancel)
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); $('empSave').click(); }
  });

  $('empSave').addEventListener('click', async () => {
    const name = $('empName').value.replace(/\s+/g, ' ').trim();
    const role = $('empRole').value;
    const email = $('empEmail').value.trim().toLowerCase();
    const btn = $('empSave');
    const fail = (m) => { $('empError').textContent = m; };

    if (!NAME_RULE.test(name)) return fail('Enter the employee’s full name.');
    if (role === 'admin' && !EMAIL_RULE.test(email)) return fail('Enter a valid email address for the admin login.');

    btn.disabled = true;
    try {
      const payload = { name, role };
      if (role === 'admin') payload.email = email;
      const res = editingId
        ? await api.updateEmployee(editingId, payload)
        : await api.registerEmployee(payload);
      employees = await api.employees();
      renderEmployees();
      $('empDialog').close();
      const wasEditing = !!editingId;
      editingId = null;
      editingRole = null;
      if (res && res.credentials) showCredentials(res.credentials, name);
      else toast(wasEditing ? `${name} updated` : `${name} added`);
    } catch (err) {
      fail(err.message || 'Could not save that employee.');
    } finally {
      btn.disabled = false;
    }
  });

  let credText = '';
  function showCredentials(credentials, name) {
    const isPassword = !!credentials.password;
    const login = credentials.login || credentials.email || credentials.employeeCode || '';
    const secret = isPassword ? credentials.password : credentials.pin;
    credText = `Login: ${login}\n${isPassword ? 'Password' : 'PIN'}: ${secret}`;
    $('credTitle').textContent = isPassword ? 'Admin login created' : 'Cashier login created';
    $('credIntro').textContent = name ? `${name} — hand these details over now.` : 'Hand these details over now.';
    $('credLogin').textContent = login;
    $('credSecretLabel').textContent = isPassword ? 'Password' : 'PIN';
    $('credSecret').textContent = secret;
    $('credCopy').textContent = 'Copy';
    $('credDialog').showModal();
  }

  $('credCopy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(credText);
      $('credCopy').textContent = 'Copied';
      setTimeout(() => { $('credCopy').textContent = 'Copy'; }, 2000);
    } catch (err) {
      toast('Copy failed — select the text and copy it by hand');
    }
  });
  $('credDone').addEventListener('click', () => $('credDialog').close());

  async function replaceCredentials(id) {
    const emp = employees.find((x) => x.id === id);
    if (!emp) return;
    const ok = await confirmEmployee(
      'Create a new login',
      `Replace the login for <strong>${esc(emp.name)}</strong>? Their current ${emp.role === 'admin' ? 'password' : 'PIN'} stops working immediately.`,
      'Yes, replace it'
    );
    if (!ok) return;
    try {
      const res = await api.resetCredentials(emp.id);
      employees = await api.employees();
      renderEmployees();
      if (res && res.credentials) showCredentials(res.credentials, emp.name);
      else toast('Login replaced');
    } catch (err) {
      toast(err.message || 'Could not replace that login');
    }
  }

  let menu = [];
  let currentMenuTab = 'all'; 

  function renderMenu() {
    const q = $('menuFilter').value.trim().toLowerCase();

    const filtered = menu.filter((m) => {
      const matchesSearch = !q || m.name.toLowerCase().includes(q);
      const matchesTab = currentMenuTab === 'all' || m.category === currentMenuTab;
      return matchesSearch && matchesTab;
    });

    const categoryData = {
      all: { label: 'All Items', icon: '' },
      coffee: { label: 'Coffee', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg>' },
      soda: { label: 'Italian Soda', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2h4"/><path d="M19 6H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2z"/><path d="M9 12h.01"/><path d="M15 16h.01"/><path d="M12 14h.01"/><path d="M7 16h.01"/><path d="M17 12h.01"/></svg>' },
      tea: { label: 'Tea', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8z"/><path d="M6 2c0 2-2 2-2 4"/><path d="M10 2c0 2-2 2-2 4"/><path d="M14 2c0 2-2 2-2 4"/></svg>' },
      pastries: { label: 'Pastries', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 20h18"/><path d="M6 20V8a6 6 0 0 1 12 0v12"/><path d="M6 12h12"/><path d="M6 16h12"/></svg>' },
      food: { label: 'Food Menu', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2v0a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3zm0 0v7"/></svg>' }
    };

    let tabsHtml = '<div class="ad-tabs-bar">';
    Object.entries(categoryData).forEach(([key, data]) => {
      const activeClass = currentMenuTab === key ? 'is-active' : '';
      tabsHtml += `<button type="button" class="ad-tab-btn ${activeClass}" data-cat="${key}">${data.icon} <span>${data.label}</span></button>`;
    });
    tabsHtml += '</div>';

    let tableHtml = '<thead><tr><th>Item</th><th>Category</th><th class="ad-num">Price</th><th class="ad-num">Available</th><th class="ad-num"></th></tr></thead><tbody>';

    if (filtered.length === 0) {
      tableHtml += '<tr><td colspan="5" class="ad-empty">No items match.</td></tr>';
    } else {
      filtered.forEach((m) => {
        const catLabel = categoryData[m.category] ? categoryData[m.category].label : m.category;
        tableHtml += `<tr>
          <td><b>${esc(m.name)}</b></td>
          <td>${catLabel}</td>
          <td class="ad-num" style="display: flex; align-items: center; justify-content: flex-end; gap: 8px; border-bottom: none;">
            <input class="ad-input ad-sm ad-price" type="text" inputmode="decimal" value="${Number(m.price).toLocaleString('en-PH')}" data-price="${esc(m.slug)}" data-db-value="${m.price}" style="width: 85px; text-align: right;">
            <button type="button" class="ad-btn ad-btn--primary ad-sm" data-edit-variant="${esc(m.slug)}" style="padding: 0.4rem 0.6rem; font-size: 0.75rem; white-space: nowrap;">Sizes</button>
          </td>
          <td class="ad-num"><label class="ad-switch"><input type="checkbox" data-active="${esc(m.slug)}" ${m.active ? 'checked' : ''}><span></span></label></td>
          <td class="ad-num"><button type="button" class="ad-btn ad-sm" data-remove="${esc(m.slug)}" title="Remove ${esc(m.name)} from the menu" aria-label="Remove ${esc(m.name)} from the menu" style="padding: 0.25rem 0.6rem; color: var(--danger); border-color: var(--border); font-weight: 700;">✕</button></td>
        </tr>`;
      });
    }
    tableHtml += '</tbody>';

    const container = $('adMenu').parentElement; 
    container.innerHTML = tabsHtml + '<table class="ad-table" id="adMenu">' + tableHtml + '</table>';

    container.querySelectorAll('.ad-tab-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        currentMenuTab = e.target.closest('.ad-tab-btn').dataset.cat;
        renderMenu(); 
      });
    });

    $('adMenu').addEventListener('change', async (e) => {
      const priceInput = e.target.closest('[data-price]');
      const toggleInput = e.target.closest('[data-active]');

      if (priceInput) {
        const rawValue = priceInput.value.replace(/,/g, '');
        const newPrice = Number(rawValue);
        const slug = priceInput.dataset.price;
        const item = menu.find((m) => m.slug === slug);

        if (!Number.isFinite(newPrice) || newPrice < 0 || newPrice > MAX_PRICE) {
          toast(`Maximum price exceeded. Please enter an amount up to ₱${MAX_PRICE.toLocaleString('en-PH', { maximumFractionDigits: 2 })}.`);
          renderMenu(); 
          return;
        }

        if (item.price === newPrice) return;

        $('menuConfirmMessage').innerHTML = `Change base price of <strong>${item.name}</strong> from <strong>₱${item.price}</strong> to <strong>₱${newPrice}</strong>?`;
        $('menuConfirmDialog').showModal();

        $('menuConfirmOk').onclick = async () => {
          $('menuConfirmDialog').close();
          await api.updateMenuItem(slug, { price: newPrice });
          item.price = newPrice; 
          toast('Base price saved');
          renderMenu();
        };
        $('menuConfirmCancel').onclick = () => { $('menuConfirmDialog').close(); renderMenu(); };

      } else if (toggleInput) {
        const isAvailable = toggleInput.checked;
        const slug = toggleInput.dataset.active;
        const item = menu.find((m) => m.slug === slug);

        document.querySelector('#menuConfirmDialog .confirm-icon').style.background = isAvailable ? '#e3f3e8' : 'var(--caramel-light)';
        document.querySelector('#menuConfirmDialog .confirm-icon').style.color = isAvailable ? '#2f7650' : '#a6371d';
        $('menuConfirmMessage').innerHTML = isAvailable ? `Make <strong>${item.name}</strong> available to customers?` : `Hide <strong>${item.name}</strong> from the customer menu?`;
        $('menuConfirmDialog').showModal();

        $('menuConfirmOk').onclick = async () => {
          $('menuConfirmDialog').close();
          await api.updateMenuItem(slug, { active: isAvailable });
          item.active = isAvailable; 
          toast(isAvailable ? 'Item is on the menu' : 'Item hidden from customers');
          renderMenu();
        };
        $('menuConfirmCancel').onclick = () => { $('menuConfirmDialog').close(); renderMenu(); };
      }
    });

    // Remove (soft delete): the row leaves the list, the record stays for receipts.
    $('adMenu').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove]');
      if (!btn) return;
      const slug = btn.dataset.remove;
      const item = menu.find((m) => m.slug === slug);
      if (!item) return;

      const dialog = $('menuConfirmDialog');
      // This dialog is shared with price / availability / add, so put the labels
      // back when it closes (Esc included) — otherwise the next confirm is mislabelled.
      if (!dialog.dataset.resetWired) {
        dialog.dataset.resetWired = '1';
        dialog.addEventListener('close', () => {
          dialog.querySelector('.confirm-title').textContent = 'Confirm Change';
          $('menuConfirmOk').textContent = 'Yes, save changes';
        });
      }

      dialog.querySelector('.confirm-icon').style.background = 'var(--caramel-light)';
      dialog.querySelector('.confirm-icon').style.color = '#a6371d';
      dialog.querySelector('.confirm-title').textContent = 'Remove item';
      $('menuConfirmOk').textContent = 'Yes, remove it';
      $('menuConfirmMessage').innerHTML = `Remove <strong>${esc(item.name)}</strong> from the menu? Past orders and receipts stay as they are. If you only want it hidden for today, use the Available switch instead.`;
      dialog.showModal();

      $('menuConfirmOk').onclick = async () => {
        dialog.close();
        btn.disabled = true;
        try {
          await api.deleteMenuItem(slug);
          toast(`"${item.name}" removed from the menu`);
          menu = await api.menu();
          renderMenu();
        } catch (err) {
          btn.disabled = false;
          toast(err.message || 'Could not remove that item');
        }
      };
      $('menuConfirmCancel').onclick = () => dialog.close();
    });
  }

  $('menuFilter').addEventListener('input', renderMenu);

  document.getElementById('view-menu').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-edit-variant]');
    if (!btn) return;

    const slug = btn.dataset.editVariant;
    const item = menu.find(m => m.slug === slug);
    if (!item || !item.variants || item.variants.length === 0) return toast('No variants found');

    $('variantItemName').textContent = `Edit Prices: ${item.name}`;
    const list = $('variantList');
    
    // Add data-db-value to the variant inputs!
    list.innerHTML = item.variants.map(v => `
      <div class="variant-row">
        <label>${v.label}</label>
        <input class="ad-price" type="text" inputmode="decimal" value="${v.price_centavos !== null ? Number(v.price).toLocaleString('en-PH') : ''}" data-id="${v.id}" data-db-value="${v.price}" placeholder="Not available">
      </div>
    `).join('');

    $('variantDialog').showModal();

    $('variantSave').onclick = () => {
      const inputs = list.querySelectorAll('input');
      const newVariants = Array.from(inputs).map(input => {
        const rawValue = input.value.replace(/,/g, '').trim();
        return {
          id: Number(input.dataset.id),
          price: rawValue === '' ? null : Number(rawValue)
        };
      });

      if (newVariants.some(v => v.price !== null && (!Number.isFinite(v.price) || v.price < 0 || v.price > MAX_PRICE))) {
        return toast(`Maximum price exceeded. Please enter an amount up to ₱${MAX_PRICE.toLocaleString('en-PH', { maximumFractionDigits: 2 })}.`);
      }

      $('variantDialog').close();
      
      document.querySelector('#menuConfirmDialog .confirm-icon').style.background = '#e0f2fe';
      document.querySelector('#menuConfirmDialog .confirm-icon').style.color = '#0284c7';
      $('menuConfirmMessage').innerHTML = `Are you sure you want to save the new prices for <strong>${item.name}</strong>?`;
      $('menuConfirmDialog').showModal();

      $('menuConfirmOk').onclick = async () => {
        $('menuConfirmDialog').close();
        try {
          $('variantSave').disabled = true;
          await api.updateVariants(slug, newVariants);
          
          item.variants.forEach(v => {
            const match = newVariants.find(nv => nv.id === v.id);
            if (match) {
              v.price = match.price;
              v.price_centavos = match.price === null ? null : Math.round(match.price * 100);
            }
          });
          
          const validPrices = item.variants.filter(v => v.price !== null).map(v => v.price);
          item.price = validPrices.length > 0 ? Math.min(...validPrices) : 0;

          toast('All prices saved');
          renderMenu(); 
        } catch (err) {
          toast(err.message || 'Failed to save prices');
        } finally {
          $('variantSave').disabled = false;
        }
      };

      $('menuConfirmCancel').onclick = () => {
        $('menuConfirmDialog').close();
        $('variantDialog').showModal(); 
      };
    };

    $('variantCancel').onclick = () => { $('variantDialog').close(); };
  });

  const TITLES = { overview: 'Overview', employees: 'Employees', menu: 'Menu', lockouts: 'Locked accounts' };

  let lockouts = [];
  let lockTick = null;

  function renderLockouts() {
    const table = $('adLockouts');
    if (!table) return;

    const now = Date.now();
    const rows = lockouts
      .map((l) => ({ ...l, left: Math.max(0, Math.ceil((l.endsAt - now) / 1000)) }))
      .filter((l) => l.left > 0);

    table.innerHTML = '<thead><tr><th>Account</th><th>Type</th><th>Employee</th><th class="ad-num">Time left</th><th></th></tr></thead><tbody>' +
      (rows.map((l) => {
        const m = Math.floor(l.left / 60);
        const s = String(l.left % 60).padStart(2, '0');
        return `<tr>
          <td><b>${esc(l.account)}</b></td>
          <td>${l.type === 'admin' ? 'Admin' : 'Cashier'}</td>
          <td>${esc(l.name || '—')}</td>
          <td class="ad-num"><span class="ad-badge" data-s="inactive">${m}:${s}</span></td>
          <td class="ad-num"><button class="ad-btn ad-sm" type="button" data-unlock="${esc(l.key)}">Unlock</button></td>
        </tr>`;
      }).join('') || '<tr><td colspan="5" class="ad-empty">Nobody is locked out.</td></tr>') + '</tbody>';
  }

  async function loadLockouts() {
    try {
      const data = await api.lockouts();
      lockouts = (data.lockouts || []).map((l) => ({ ...l, endsAt: Date.now() + (Number(l.secondsLeft) || 0) * 1000 }));
      renderLockouts();
    } catch (err) {
      console.error('Lockouts load failed:', err.message);
    }
  }

  $('adLockouts')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-unlock]');
    if (!btn) return;
    const key = btn.dataset.unlock;
    btn.disabled = true;
    try {
      await api.unlock(key);
      toast('Unlocked');
      await loadLockouts();
    } catch (err) {
      btn.disabled = false;
      toast(err.message || 'Could not unlock');
    }
  });

  if (!lockTick) lockTick = setInterval(renderLockouts, 1000);
  function show() {
    const view = TITLES[location.hash.slice(1)] ? location.hash.slice(1) : 'overview';
    document.querySelectorAll('.ad-view').forEach((s) => { s.hidden = s.id !== 'view-' + view; });
    document.querySelectorAll('.ad-link').forEach((a) => {
      const on = a.dataset.view === view;
      a.classList.toggle('is-active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    $('adTitle').textContent = TITLES[view];
  }
  window.addEventListener('hashchange', show);

  (async () => {
    try {
      const meRes = await fetch('/api/auth/me');
      if (!meRes.ok) throw new Error('Not authorized');
      const me = await meRes.json();
      ME = Number(me.id) || 0;
      if (me.name) $('adUser').textContent = `${me.role === 'admin' ? 'Admin' : 'Staff'} · ${me.name}`;
      renderOverview(await api.stats());
      employees = await api.employees(); renderEmployees();
      menu = await api.menu(); renderMenu();
      await loadLockouts();
      setInterval(loadLockouts, 15000);
      // Keep the counts live without a Refresh button.
      setInterval(async () => {
        try { renderOverview(await api.stats()); } catch (err) { /* keep the last numbers */ }
      }, 30000);
      show();
    } catch (error) {
      window.location.href = 'admin-login.html';
    }
  })();

  // =========================================
  // PRICE FORMATTING & RESTRICTIONS (CLEAN)
  // =========================================

  // 1. Handle keyboard input: Block invalid chars & handle Enter key
  document.addEventListener('keydown', (e) => {
    if (e.target.classList.contains('ad-price')) {
      
      // Block letters and symbols
      if (['e', 'E', '+', '-'].includes(e.key)) {
        e.preventDefault();
        return;
      }

      // Handle Enter key (Confirm the input)
      if (e.key === 'Enter') {
        e.preventDefault(); // Stop the dialog from closing
        e.target.blur();    // Force the input to lose focus (triggers focusout validation)
      }
    }
  });

  // 2. Save original value & strip commas on focus
  document.addEventListener('focusin', (e) => {
    if (e.target.classList.contains('ad-price')) {
      e.target.value = e.target.value.replace(/,/g, '');
    }
  });

  // 3. Sanitize characters while typing (no aggressive blocking)
  document.addEventListener('input', (e) => {
    if (e.target.classList.contains('ad-price')) {
      let cleanValue = e.target.value.replace(/[^0-9.]/g, '');
      const parts = cleanValue.split('.');
      if (parts.length > 2) {
        cleanValue = parts[0] + '.' + parts.slice(1).join('');
      }
      e.target.value = cleanValue;
    }
  });

  // 4. On focusout, check if it exceeds MAX_PRICE. If so, revert to DB value.
  document.addEventListener('focusout', (e) => {
    if (e.target.classList.contains('ad-price')) {
      let rawValue = e.target.value.replace(/,/g, '').trim();
      
      if (rawValue === '') return; 

      let num = Number(rawValue);
      
      // Check if data-db-value exists (it won't for new items)
      const hasDbValue = e.target.dataset.dbValue !== undefined;
      const dbValue = hasDbValue ? Number(e.target.dataset.dbValue) : 0;

      // If it's over the limit or invalid, revert or clear
      if (isNaN(num) || num < 0 || num > MAX_PRICE) {
        if (hasDbValue) {
          e.target.value = dbValue.toLocaleString('en-PH', { maximumFractionDigits: 2 });
        } else {
          e.target.value = ''; // Clear it if it's a new item
        }
        toast(`Maximum price exceeded. Please enter an amount up to ₱${MAX_PRICE.toLocaleString('en-PH', { maximumFractionDigits: 2 })}.`);
      } else {
        // Format normally
        e.target.value = num.toLocaleString('en-PH', { maximumFractionDigits: 2 });
      }
    }
  });

  // =========================================
  // ADD NEW ITEM LOGIC
  // =========================================
  let pendingImageFile = null;
  const addItemDialog = $('addItemDialog');
  const addItemError = $('addItemError');
  const addItemVariantsContainer = $('addItemVariantsContainer');

  // Reset the form whenever the dialog closes. Registered once, not once per open.
  addItemDialog.addEventListener('close', () => {
    $('addItemForm').reset();
    addItemError.textContent = '';
    resetImageUploader();
  });

  // =========================================
  // LIVE FEEDBACK — Add Item dialog
  // The rules the Save button enforces, shown while typing instead of after.
  // Wrapped in its own scope so nothing here can collide with names above.
  // =========================================
  (() => {
    const errLine = $('addItemError');
    const SIZE_RULE = /^(?=.*\p{L})[\p{L}\p{N}\p{M} .'\/+-]{1,20}$/u;
    const SIZE_STRIP = /[^\p{L}\p{N}\p{M} .'\/+-]/gu;

    const FIELDS = {
      addItemName: {
        rule: ITEM_NAME_RULE,
        strip: /[^\p{L}\p{M} ]/gu,
        max: 60,
        empty: 'Item name is required.',
        bad: 'Letters only — spaces between words, at least 2 letters.',
      },
      addItemGroup: {
        rule: GROUP_NAME_RULE,
        // Letters, spaces and hyphens only — no combining marks left behind, no . or '
        strip: /[^\p{L} -]/gu,
        max: 60,
        empty: 'Group name is required.',
        bad: 'Letters, spaces and - only, starting with a letter.',
      },
      addItemDesc: {
        rule: ITEM_DESC_RULE,
        strip: /[^\p{L}\p{M} ]/gu,
        max: 200,
        empty: 'Description is required.',
        bad: 'Letters only — spaces between words, at least 2 letters.',
      },
    };

    // One hint line per field, created once, sitting right under its input.
    function hintFor(input) {
      let el = input.nextElementSibling;
      if (!el || !el.classList.contains('ad-field-hint')) {
        el = document.createElement('small');
        el.className = 'ad-field-hint';
        input.insertAdjacentElement('afterend', el);
      }
      return el;
    }

    function paint(input, touched) {
      const spec = FIELDS[input.id];
      const hint = hintFor(input);
      const value = input.value.replace(/\s+/g, ' ').trim();
      const bad = value !== '' && !spec.rule.test(value);
      const empty = value === '' && touched;

      input.classList.toggle('is-invalid', bad);
      hint.classList.toggle('is-bad', bad || empty);
      hint.classList.toggle('is-count', !bad && !empty);
      hint.textContent = bad ? spec.bad : empty ? spec.empty : `${value.length}/${spec.max}`;
    }

    document.addEventListener('input', (e) => {
      const input = e.target.closest('#addItemName, #addItemGroup, #addItemDesc, .custom-size-input');
      if (!input) return;

      // "Other" size: strip banned characters as they are typed, warn on the same line.
      if (input.classList.contains('custom-size-input')) {
        const clean = input.value.replace(/[^A-Za-z ]/g, '').replace(/ {2,}/g, ' ').slice(0, 20);
        if (clean !== input.value) input.value = clean;
        input.closest('.variant-row').querySelector('[data-variant-label]').value = clean;
        const core = clean.trim();
        const bad = core !== '' && !/^[A-Za-z]+(?: [A-Za-z]+)*$/.test(core);
        input.classList.toggle('is-invalid', bad);
        errLine.textContent = bad ? 'A custom size can only be letters (up to 20 characters).' : '';
        return;
      }

      // Name / group / description: drop banned characters without losing the caret.
      const spec = FIELDS[input.id];
      const before = input.value;
      const clean = before.replace(spec.strip, '').replace(/ {2,}/g, ' ').replace(/^ +/, '');
      if (clean !== before) {
        const caret = Math.max(input.selectionStart - (before.length - clean.length), 0);
        input.value = clean;
        input.setSelectionRange(caret, caret);
      }
      paint(input, true);
    });
  })();

  const uploadZone = $('uploadZone');
  const fileInput = $('addItemImageUpload');
  const uploadPreview = $('uploadPreview');
  const uploadZoneText = $('uploadZoneText');
  const hiddenImageInput = $('addItemImage');
  const btnRemoveImage = $('btnRemoveImage');

  // Real size labels per category, taken from the items already loaded.
  // Prevents the admin from offering a size the customer menu does not know.
  function categorySizes(category) {
    const out = [];
    menu.forEach((m) => {
      if (m.category !== category) return;
      (m.variants || []).forEach((v) => {
        if (v.label && !out.includes(v.label)) out.push(v.label);
      });
    });
    return out.length ? out : ['Regular'];
  }

  // Helper to create a variant row with Category-Aware Pills
  function createVariantRow(label = '', category = 'coffee') {
    const row = document.createElement('div');
    row.className = 'variant-row';
    row.style.cssText = 'display: flex; gap: 8px; margin-bottom: 8px; align-items: center;';

    const sizes = categorySizes(category);
    let pillsHtml = '';
    
    sizes.forEach(size => {
      const isActive = size === label ? 'is-active' : '';
      pillsHtml += `<button type="button" class="size-pill ${isActive}" data-size="${size}">${size}</button>`;
    });
    
    // Add the "Other" pill
    const isCustom = label && !sizes.includes(label);
    pillsHtml += `<button type="button" class="size-pill ${isCustom ? 'is-active' : ''}" data-size="custom">Other</button>`;

    row.innerHTML = `
      <div style="flex: 1; display: flex; flex-wrap: wrap; gap: 4px; align-items: center;">
        <div class="size-pill-group" style="display: flex; gap: 4px; flex-wrap: wrap;">
          ${pillsHtml}
        </div>
        <input type="hidden" data-variant-label value="${label}" required>
        <input type="text" class="ad-input custom-size-input" maxlength="20" value="${isCustom ? esc(label) : ''}" placeholder="Type size..." style="display: ${isCustom ? 'block' : 'none'}; flex: 1;">
      </div>
      <input class="ad-input ad-price" type="text" inputmode="decimal" placeholder="Price" data-variant-price required style="width: 100px;">
      <button type="button" class="ad-btn ad-sm" style="padding: 0 0.6rem; color: var(--danger); border-color: var(--border); font-weight: bold; font-size: 1.1rem;" onclick="this.parentElement.remove()">×</button>
    `;

    // Event listeners for the pills
    const hiddenInput = row.querySelector('[data-variant-label]');
    const pillGroup = row.querySelector('.size-pill-group');
    const customInput = row.querySelector('.custom-size-input');

    pillGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('.size-pill');
      if (!btn) return;

      pillGroup.querySelectorAll('.size-pill').forEach(b => b.classList.remove('is-active'));
      btn.classList.add('is-active');

      const size = btn.dataset.size;
      if (size === 'custom') {
         customInput.style.display = 'block';
         customInput.focus();
         hiddenInput.value = customInput.value;
      } else {
         customInput.style.display = 'none';
         hiddenInput.value = size;
      }
    });

    customInput.addEventListener('input', (e) => {
      // A typed "Other" size is letters and single spaces only.
      const clean = e.target.value.replace(/[^A-Za-z ]/g, '').replace(/ {2,}/g, ' ').replace(/^ +/, '').slice(0, 20);
      if (clean !== e.target.value) e.target.value = clean;
      hiddenInput.value = clean;
    });

    return row;
  }

  // Helper to render Group Pills based on Category
  function renderGroupPills(category) {
    const uniqueGroups = [...new Set(
      menu
        .filter(m => m.category === category && m.group_name)
        .map(m => m.group_name)
    )];
    
    const container = $('groupPillsContainer');
    
    if (uniqueGroups.length === 0) {
      container.innerHTML = '<span style="font-size: 0.8rem; color: var(--ink-muted);">No existing groups for this category. Type one above to create it.</span>';
      return;
    }

    container.innerHTML = uniqueGroups.map(g => 
      `<button type="button" class="cat-pill" data-group="${esc(g)}">${esc(g)}</button>`
    ).join('');
  }

  // 1. Open Dialog & Set Smart Defaults
  $('btnAddItem').addEventListener('click', () => {
    $('addItemForm').reset();
    addItemError.textContent = '';
    resetImageUploader();

    // Reset category pills UI back to default ('coffee')
    $('addItemCategory').value = 'coffee';
    document.querySelectorAll('.cat-pill[data-cat]').forEach(p => {
    p.classList.toggle('is-active', p.dataset.cat === 'coffee');
    });

    // Populate Group Pills based on default category
    renderGroupPills('coffee');
    $('addItemGroup').value = '';

    // Reset variants with Smart Defaults
    addItemVariantsContainer.innerHTML = '';
    addItemVariantsContainer.appendChild(createVariantRow('Medium', 'coffee'));
    addItemVariantsContainer.appendChild(createVariantRow('Large', 'coffee'));

    addItemDialog.showModal();
    $('addItemName').focus();
  });

  // Handle Category Pill Clicks
  document.querySelectorAll('.cat-pill[data-cat]').forEach(pill => {
    pill.addEventListener('click', (e) => {
      // Only target category pills for the active state, not group pills
      document.querySelectorAll('.cat-pill[data-cat]').forEach(p => p.classList.remove('is-active'));
      e.target.classList.add('is-active');
      
      const cat = e.target.dataset.cat;
      $('addItemCategory').value = cat;

      // Update Variants
      addItemVariantsContainer.innerHTML = '';
      const catSizes = categorySizes(cat);
      if (['coffee', 'soda', 'tea'].includes(cat)) {
        addItemVariantsContainer.appendChild(createVariantRow(catSizes[0] || 'Medium', cat));
        addItemVariantsContainer.appendChild(createVariantRow(catSizes[1] || catSizes[0] || 'Large', cat));
      } else {
        addItemVariantsContainer.appendChild(createVariantRow(catSizes[0] || 'Regular', cat));
      }

      // Update Group Pills
      renderGroupPills(cat);
      $('addItemGroup').value = '';
    });
  });

  // Handle Group Pill Clicks & Manual Input
  $('groupPillsContainer').addEventListener('click', (e) => {
    const btn = e.target.closest('.cat-pill');
    if (!btn) return;
    
    // Toggle active states
    $('groupPillsContainer').querySelectorAll('.cat-pill').forEach(b => b.classList.remove('is-active'));
    btn.classList.add('is-active');
    
    // Update input
    $('addItemGroup').value = btn.dataset.group;
  });

  $('addItemGroup').addEventListener('input', () => {
    // If user types manually, remove active state from all pills
    $('groupPillsContainer').querySelectorAll('.cat-pill').forEach(b => b.classList.remove('is-active'));
  });

  // 2. Add Variant Row Manually
  $('addItemCancel').addEventListener('click', () => addItemDialog.close());
  $('addItemForm').addEventListener('keydown', (e) => {      // Enter must not act as Cancel; price boxes already handle Enter themselves
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault();
  });
  $('btnAddVariantRow').addEventListener('click', () => {
    const currentCat = $('addItemCategory').value;
    addItemVariantsContainer.appendChild(createVariantRow('', currentCat));
  });

  // 3. Save New Item (With Confirmation)
  $('btnSaveNewItem').addEventListener('click', () => {
    const name = $('addItemName').value.trim();
    const image = $('addItemImage').value.trim();
    const groupName = $('addItemGroup').value.trim();
    const description = $('addItemDesc').value.trim();

    if (!name) return addItemError.textContent = 'Item name is required.';
    if (!image) return addItemError.textContent = 'Please upload a product image.';
    if (!groupName) return addItemError.textContent = 'Group name is required.';
    if (!description) return addItemError.textContent = 'Description is required.';

    if (!ITEM_NAME_RULE.test(name)) {
      return addItemError.textContent = 'Item name: letters and spaces only, 2 to 60 characters.';
    }
    if (!GROUP_NAME_RULE.test(groupName)) {
      return addItemError.textContent = "Group name: letters, spaces and . ' - only, 2 to 60 characters.";
    }
    if (!ITEM_DESC_RULE.test(description)) {
      return addItemError.textContent = 'Description: letters and spaces only, 2 to 200 characters.';
    }

    const variantRows = addItemVariantsContainer.querySelectorAll('.variant-row');
    const variants = [];
    
    for (const row of variantRows) {
      const label = row.querySelector('[data-variant-label]').value.replace(/\s+/g, ' ').trim();
      const priceRaw = row.querySelector('[data-variant-price]').value.replace(/,/g, '');
      const price = Number(priceRaw);

      if (!label) return addItemError.textContent = 'All sizes must have a name.';
      if (row.querySelector('.custom-size-input').style.display !== 'none' && !/^[A-Za-z]+(?: [A-Za-z]+)*$/.test(label)) {
        return addItemError.textContent = 'A custom size can only be letters, up to 20 characters.';
      }
      if (!SIZE_RULE.test(label)) {
        return addItemError.textContent = `"${label}" isn't a valid size. Use letters or numbers, up to 20 characters.`;
      }
      if (!Number.isFinite(price) || price <= 0 || price > MAX_PRICE) {
        return addItemError.textContent = `Prices must be between 0.01 and ₱${MAX_PRICE.toLocaleString('en-PH')}.`;
      }
      variants.push({ label, price });
    }

    if (variants.length === 0) return addItemError.textContent = 'At least one size is required.';

    // Show Confirmation Dialog
    document.querySelector('#menuConfirmDialog .confirm-icon').style.background = '#e0f2fe';
    document.querySelector('#menuConfirmDialog .confirm-icon').style.color = '#0284c7';
    $('menuConfirmMessage').innerHTML = `Are you sure you want to add <strong>${esc(name)}</strong> to the menu?`;
    $('menuConfirmDialog').showModal();

    // If Confirmed, Fire the API
    $('menuConfirmOk').onclick = async () => {
      $('menuConfirmDialog').close();
      $('btnSaveNewItem').disabled = true;
      
      try {
        const category = $('addItemCategory').value;
        const group_name = $('addItemGroup').value.trim();
        const description = $('addItemDesc').value.trim();
        
        const payload = { name, category, group_name, description, image, variants };
        await api.addMenuItem(payload);
        
        addItemDialog.close();
        toast(`"${name}" added to menu`);
        
        menu = await api.menu(); 
        renderMenu();
      } catch (err) {
        addItemError.textContent = err.message;
      } finally {
        $('btnSaveNewItem').disabled = false;
      }
    };

    $('menuConfirmCancel').onclick = () => {
      $('menuConfirmDialog').close();
    };
  });

  // =========================================
  // 5. DRAG & DROP IMAGE UPLOAD
  // =========================================
  uploadZone.addEventListener('click', (e) => {
    if (e.target.closest('#btnRemoveImage')) {
      e.preventDefault();
      e.stopPropagation();
      resetImageUploader();
      return;
    }
    fileInput.click();
  });

  uploadZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadZone.classList.add('is-dragover');
  });

  uploadZone.addEventListener('dragleave', (e) => {
    e.preventDefault();
    uploadZone.classList.remove('is-dragover');
  });

  uploadZone.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadZone.classList.remove('is-dragover');
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileUpload(e.dataTransfer.files[0]);
    }
  });

  fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFileUpload(e.target.files[0]);
    }
  });

  async function handleFileUpload(file) {
    const validTypes = ['image/jpeg', 'image/png'];
    if (!validTypes.includes(file.type)) {
      return toast('Invalid format. Please upload a .jpg, .jpeg, or .png image.');
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      uploadPreview.src = e.target.result;
      uploadPreview.style.display = 'block';
      btnRemoveImage.style.display = 'flex';
      uploadZoneText.textContent = 'Uploading...';
    };
    reader.readAsDataURL(file);

    // 1. Upload the image FIRST
    uploadZoneText.textContent = 'Uploading image...';
    const currentItemName = $('addItemName').value.trim() || 'item';
    const formData = new FormData();
    formData.append('image', file);
    formData.append('itemName', currentItemName); // Send the name so backend can slugify it

    try {
      const res = await fetch('/api/admin/upload', {
        method: 'POST',
        body: formData
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');

      hiddenImageInput.value = data.imagePath;
      uploadZoneText.textContent = 'Image uploaded successfully ✓';
      uploadZoneText.style.color = 'var(--success, #2f7650)';

    } catch (err) {
      resetImageUpload();
      uploadZoneText.textContent = 'Upload failed. Click to try again.';
      uploadZoneText.style.color = 'var(--danger, #a6371d)';
      uploadPreview.style.display = 'none';
      hiddenImageInput.value = '';
      toast(err.message);
    }
  }

  function resetImageUploader() {
    pendingImageFile = null;
    if (fileInput) fileInput.value = '';
    if (hiddenImageInput) hiddenImageInput.value = '';
    if (uploadPreview) {
      uploadPreview.src = '';
      uploadPreview.style.display = 'none';
    }
    if (btnRemoveImage) btnRemoveImage.style.display = 'none';
    if (uploadZoneText) {
      uploadZoneText.textContent = 'Click to browse or drag & drop an image here';
      uploadZoneText.style.color = 'var(--ink-muted)';
    }
  }
})();