/* =====================================================================
   ADMIN LOGIN — admin-login.js
   ===================================================================== */
(() => {
  'use strict';

  const form = document.getElementById('adminLoginForm');
  const err = document.getElementById('adError');
  const btn = document.getElementById('adSubmit');
  const pass = document.getElementById('adPassword');
  const wait = document.getElementById('adWait'); // optional
  const emailInput = document.getElementById('adEmail');

  /* ---------- INPUT SHAPE ---------- */
  const EMAIL_RULE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const PASSWORD_MIN = 8;
  const PASSWORD_MAX = 72;   // bcrypt only reads the first 72 bytes, so anything past that is ignored anyway

  // An email address never contains a space: drop them as they are typed or pasted.
  emailInput.addEventListener('input', () => {
    const next = emailInput.value.replace(/\s+/g, '').slice(0, 254);
    if (next !== emailInput.value) emailInput.value = next;
  });

  const IDLE_LABEL = 'Sign in to Dashboard';
  let waitTimer = null;

  // Every exit path goes through this, so the button can never stay disabled.
  function resetButton() {
    btn.disabled = false;
    btn.textContent = IDLE_LABEL;
  }

  function stopWait() {
    if (waitTimer) { clearInterval(waitTimer); waitTimer = null; }
    if (wait) { wait.hidden = true; wait.textContent = ''; }
  }

  function setWait(seconds) {
    stopWait();
    let left = Math.ceil(Number(seconds) || 0);
    if (!(left > 0)) { resetButton(); return; }

    btn.disabled = true;

    const paint = () => {
      if (left <= 0) { stopWait(); resetButton(); return; }
      const m = Math.floor(left / 60);
      const s = String(left % 60).padStart(2, '0');
      btn.textContent = `Locked — ${m}:${s}`;
      if (wait) {
        wait.textContent = `Too many wrong tries. Try again in ${m}:${s}.`;
        wait.hidden = false;
      }
      left--;
    };

    paint();
    waitTimer = setInterval(paint, 1000);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (btn.disabled) return; // Enter key while locked
    err.hidden = true;

    const email = emailInput.value.trim().toLowerCase();
    const password = pass.value;

    if (!email) {
      err.textContent = 'Enter your email address.';
      err.hidden = false;
      emailInput.focus();
      return;
    }
    if (!EMAIL_RULE.test(email)) {
      err.textContent = 'That does not look like an email address (e.g. owner@coffeespot.com).';
      err.hidden = false;
      emailInput.focus();
      return;
    }
    if (!password) {
      err.textContent = 'Enter your password.';
      err.hidden = false;
      pass.focus();
      return;
    }
    if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
      err.textContent = `Password must be ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`;
      err.hidden = false;
      pass.focus();
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Signing in...';

    try {
      const res = await fetch('/api/auth/admin-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });

      const data = await res.json().catch(() => ({}));
      const retry = Number(res.headers.get('Retry-After')) || Number(data.retryAfter) || 0;

      // Locked out, or the IP limiter tripped: stay shut for the real time left.
      if (res.status === 423 || res.status === 429 || retry > 0) {
        pass.value = '';
        err.textContent = data.error || 'Too many wrong tries. Please wait.';
        err.hidden = false;
        setWait(retry || 60);
        return;
      }

      if (!res.ok) throw new Error(data.error || 'Login failed.');

      window.location.href = '/admin';
      return;

    } catch (ex) {
      err.textContent = ex.message || 'Login failed.';
      err.hidden = false;
      pass.value = '';
      resetButton();
    }
  });
})();

/* ---------- input filter: email = letters, digits, @ and . only ----------
   password = letters, digits and _ only, no spaces.
   Everything else is removed the moment it is typed or pasted. */
(() => {
  'use strict';

  const EMAIL_BAD = /[^A-Za-z0-9@.]/g;
  const PASS_BAD  = /[^A-Za-z0-9_]/g;

  const email = document.getElementById('adEmail');
  const pass  = document.getElementById('adPassword');
  if (!email || !pass) return;

  function scrub(el, bad) {
    const before = el.value;
    const after  = before.replace(bad, '');
    if (after === before) return;

    // put the caret back where the person was typing
    const at = el.selectionStart ?? after.length;
    const lost = before.slice(0, at).length - before.slice(0, at).replace(bad, '').length;
    el.value = after;
    const pos = Math.max(0, at - lost);
    try { el.setSelectionRange(pos, pos); } catch { /* not supported, ignore */ }
  }

  email.addEventListener('input', () => scrub(email, EMAIL_BAD));
  pass.addEventListener('input', () => scrub(pass, PASS_BAD));
})();