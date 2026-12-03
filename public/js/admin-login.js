/* =====================================================================
   ADMIN LOGIN — admin-login.js
   ===================================================================== */
(() => {
  'use strict';

  const form = document.getElementById('adminLoginForm');
  const err = document.getElementById('adError');
  const btn = document.getElementById('adSubmit');
  const wait = document.getElementById('adWait');

  let waitTimer = null;

  function formatWait(msLeft) {
    const total = Math.max(1, Math.ceil(msLeft / 1000));
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return mins ? `${mins}m ${String(secs).padStart(2, '0')}s` : `${secs}s`;
  }

  // Same labels as the staff page: headline, live wait, disabled button.
  function showWait(untilMs, headline) {
    if (waitTimer) clearInterval(waitTimer);
    btn.textContent = 'Sign in to Dashboard';
    const tick = () => {
      const left = untilMs - Date.now();
      if (left <= 0) {
        clearInterval(waitTimer);
        waitTimer = null;
        wait.hidden = true;
        err.textContent = 'You can try again now.';
        err.hidden = false;
        btn.disabled = false;
        return;
      }
      btn.disabled = true;
      err.textContent = headline;
      err.hidden = false;
      wait.textContent = `Try again in ${formatWait(left)}.`;
      wait.hidden = false;
    };
    tick();
    waitTimer = setInterval(tick, 1000);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    wait.hidden = true;

    const email = document.getElementById('adEmail').value.trim();
    const password = document.getElementById('adPassword').value;

    if (!email || !password) {
      err.textContent = 'Please enter your email and password.';
      err.hidden = false;
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Signing in...';
    let locked = false;

    try {
      const res = await fetch('/api/auth/admin-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      
      const data = await res.json().catch(() => ({}));
      if (res.ok) return (window.location.href = '/admin');

      const seconds = Number(data.retryAfter);
      const triesLeft = Number.isInteger(data.attemptsLeft) ? data.attemptsLeft : null;

      if (res.status === 423 || res.status === 429) {
        locked = true;
        const waitMs = (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000;
        showWait(Date.now() + waitMs, res.status === 423 ? 'Too many wrong tries.' : 'Too many attempts.');
        document.getElementById('adPassword').value = '';
        return;
      }

      document.getElementById('adPassword').value = '';
      if (triesLeft !== null && triesLeft > 0) {
        const word = triesLeft === 1 ? 'try' : 'tries';
        err.textContent = `Wrong email or password. ${triesLeft} ${word} left before a temporary lock.`;
      } else {
        err.textContent = data.error || 'Login failed.';
      }
      err.hidden = false;
      return;

    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      document.getElementById('adPassword').value = '';
      btn.textContent = 'Sign in to Dashboard';
      btn.disabled = false;
    }
  });
})();