/* =====================================================================
   SHOW / HIDE SECRET
   Any [data-eye="<input id>"] button flips that input between
   type="password" and type="text". Loaded by staff-login.html (PIN) and
   admin-login.html (password), so both cards behave the same.
   ===================================================================== */
(() => {
  'use strict';

  // Numeric fields (the staff PIN): strip anything that is not 0-9, on
  // typing and on paste, so letters and symbols never reach the login call.
  document.querySelectorAll('[data-digits]').forEach((input) => {
    const digitsOnly = () => {
      const next = input.value.replace(/\D+/g, '');
      if (next !== input.value) input.value = next;
    };
    input.addEventListener('input', digitsOnly);
    input.addEventListener('paste', () => setTimeout(digitsOnly, 0));
  });

  document.querySelectorAll('[data-eye]').forEach((btn) => {
    const input = document.getElementById(btn.dataset.eye);
    if (!input) return;

    const sync = () => {
      const shown = input.type === 'text';
      btn.setAttribute('aria-pressed', String(shown));
      btn.setAttribute('aria-label', shown ? 'Hide password' : 'Show password');
      btn.setAttribute('title', shown ? 'Hide password' : 'Show password');
    };

    btn.addEventListener('click', () => {
      input.type = input.type === 'password' ? 'text' : 'password';
      sync();
      // keep the caret at the end so the user can carry on typing
      input.focus({ preventScroll: true });
      const end = input.value.length;
      try { input.setSelectionRange(end, end); } catch (e) { /* some browsers refuse on password */ }
    });

    sync();
  });
})();