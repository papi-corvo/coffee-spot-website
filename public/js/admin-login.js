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

    const email = document.getElementById('adEmail').value.trim();
    const password = pass.value;

    if (!email || !password) {
      err.textContent = 'Please enter your email and password.';
      err.hidden = false;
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