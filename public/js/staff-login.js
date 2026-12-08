(() => {
  const lgForm = document.getElementById('lgForm');
  const lgErr = document.getElementById('lgError');
  const lgOk = document.getElementById('lgSuccess');
  const lgBtn = document.getElementById('lgSubmit');
    const lgWait = document.getElementById('lgWait');

  /* ---------- INPUT SHAPE ---------- */
  // Employee ID: a letter or number first, then letters, numbers and dashes.
  // PIN: 4 to 8 digits. Anything else never reaches the login call.
  const CODE_RULE = /^[A-Za-z0-9][A-Za-z0-9-]{1,19}$/;
  const PIN_RULE = /^\d{4,8}$/;
  const codeInput = document.getElementById('lgCode');
  const pinInput = document.getElementById('lgPin');

  codeInput.addEventListener('input', () => {
    const next = codeInput.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);
    if (next !== codeInput.value) codeInput.value = next;
  });
  pinInput.addEventListener('input', () => {
    const next = pinInput.value.replace(/\D+/g, '').slice(0, 8);
    if (next !== pinInput.value) pinInput.value = next;
  });

  /* ---------- LOCKOUT LABELS ---------- */
  let waitTimer = null;

  function stopWait() {
    if (waitTimer) { clearInterval(waitTimer); waitTimer = null; }
  }

  function formatWait(msLeft) {
    const total = Math.max(1, Math.ceil(msLeft / 1000));
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return mins ? `${mins}m ${String(secs).padStart(2, '0')}s` : `${secs}s`;
  }

  // Keeps the card honest while a lock is running: headline, live countdown,
  // and a disabled button until the wait is actually over.
  function showWait(untilMs, headline) {
    stopWait();
    const tick = () => {
      const left = untilMs - Date.now();
      if (left <= 0) {
        stopWait();
        lgWait.hidden = true;
        lgErr.textContent = 'You can try again now.';
        lgErr.hidden = false;
        lgBtn.disabled = false;
        return;
      }
      lgBtn.disabled = true;
      lgErr.textContent = headline;
      lgErr.hidden = false;
      lgWait.textContent = `Try again in ${formatWait(left)}.`;
      lgWait.hidden = false;
    };
    tick();
    waitTimer = setInterval(tick, 1000);
  }

  lgForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    lgErr.hidden = true;
    lgOk.hidden = true;

    const employeeCode = codeInput.value.trim().toUpperCase();
    const pin = pinInput.value;

    if (!employeeCode) {
      lgErr.textContent = 'Enter your employee ID.';
      lgErr.hidden = false;
      codeInput.focus();
      return;
    }
    if (!CODE_RULE.test(employeeCode)) {
      lgErr.textContent = 'Employee ID: letters, numbers and dashes only (e.g. EMP-001).';
      lgErr.hidden = false;
      codeInput.focus();
      return;
    }
    if (!PIN_RULE.test(pin)) {
      lgErr.textContent = 'PIN must be 4 to 8 numbers.';
      lgErr.hidden = false;
      pinInput.focus();
      return;
    }

    stopWait();
    lgWait.hidden = true;
    lgBtn.disabled = true;
    let locked = false;
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeCode, pin })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        window.location.href = '/cashier';
        return;
      }

      const seconds = Number(data.retryAfter);
      const triesLeft = Number.isInteger(data.attemptsLeft) ? data.attemptsLeft : null;

      if (res.status === 423 || res.status === 429) {
        locked = true;
        const waitMs = (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000;
        showWait(Date.now() + waitMs, res.status === 423 ? 'Too many wrong tries.' : 'Too many attempts.');
        document.getElementById('lgPin').value = '';
        return;
      }

      document.getElementById('lgPin').value = '';
      if (triesLeft !== null && triesLeft > 0) {
        const word = triesLeft === 1 ? 'try' : 'tries';
        lgErr.textContent = `Wrong employee ID or PIN. ${triesLeft} ${word} left before a temporary lock.`;
      } else {
        lgErr.textContent = data.error || 'Login failed.';
      }
      lgErr.hidden = false;
    } catch (ex) {
      lgErr.textContent = ex.message;
      lgErr.hidden = false;
      document.getElementById('lgPin').value = '';
    } finally {
      if (!locked) lgBtn.disabled = false;
    }
  });
})();