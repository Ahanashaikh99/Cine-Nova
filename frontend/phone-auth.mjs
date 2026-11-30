import { normalizePhoneNumber, socialAuthError } from './social-auth.mjs';
import { friendlyError } from './api.mjs';

// Keep reCAPTCHA on a regular page so its challenge can receive focus outside a modal dialog.
export function phonePage({ api, getClient, signal, onSignedIn }) {
  let client;
  let timer;
  let busy = true;
  let sentNumber = '';
  let resendAt = 0;
  const html = `<div class="container page"><section class="phone-auth-panel" aria-labelledby="phone-title">
    <a class="text-link phone-back" href="#/account">Back to sign-in options</a>
    <p class="eyebrow">YOUR OWN LITTLE CINEMA</p><h1 id="phone-title">Your number.<br>Your cinema.</h1>
    <p>We’ll send a six-digit code to your phone. Your first verification creates a Cine-Nova account.</p>
    <p id="phone-status" role="status" aria-live="polite">Preparing phone verification…</p>
    <p class="form-error" id="phone-error" role="alert" hidden></p>
    <button class="button secondary" id="phone-retry" data-action="retry" hidden>Retry setup</button>
    <form id="phone-number-form"><label>Phone number<input id="phone-number" type="tel" autocomplete="tel" maxlength="30" placeholder="+82 10 1234 5678" aria-describedby="phone-help" required><span class="phone-help" id="phone-help">Include your country code: +82 10 1234 5678 or +1 212 555 0123.</span></label>
      <label class="phone-consent"><input id="phone-consent" type="checkbox" required><span>I agree to receive a verification SMS. Message rates may apply. Google sends and stores my number for authentication and abuse prevention.</span></label>
      <button class="button primary full-width" id="phone-send" type="submit" disabled>Send verification code</button>
    </form>
    <form id="phone-code-form" hidden><label>Verification code<input id="phone-code" class="phone-code-input" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" maxlength="6" placeholder="000000" required></label><button class="button primary full-width" id="phone-confirm" type="submit">Verify and continue</button><div class="phone-actions"><button class="text-link" id="phone-resend" type="button">Resend code</button><button class="text-link" id="phone-change" type="button">Change number</button></div></form>
    <div class="phone-recaptcha" id="phone-recaptcha"></div>
  </section></div>`;
  const cleanup = () => { clearInterval(timer); client?.cancelPhone(); };
  return { html, cleanup, after: async () => {
    const el = id => document.getElementById(id);
    const numberForm = el('phone-number-form');
    const codeForm = el('phone-code-form');
    const number = el('phone-number');
    const consent = el('phone-consent');
    const code = el('phone-code');
    const send = el('phone-send');
    const confirm = el('phone-confirm');
    const resend = el('phone-resend');
    const change = el('phone-change');
    const error = el('phone-error');
    const status = el('phone-status');
    function controls() {
      if (signal.aborted) return;
      const remaining = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      number.disabled = consent.disabled = code.disabled = confirm.disabled = change.disabled = busy;
      send.disabled = resend.disabled = busy || remaining > 0;
      send.textContent = remaining ? `Send another code in ${remaining}s` : 'Send verification code';
      resend.textContent = remaining ? `Resend in ${remaining}s` : 'Resend code';
    }
    function showError(reason) {
      if (signal.aborted) return;
      error.textContent = reason.status ? friendlyError(reason) : socialAuthError(reason);
      error.hidden = false;
    }
    async function sendCode(phone) {
      if (busy || Date.now() < resendAt || !consent.checked) return;
      error.hidden = true;
      let normalized;
      try { normalized = normalizePhoneNumber(phone); } catch (reason) { showError(reason); return; }
      busy = true;
      controls();
      status.textContent = 'Complete verification below to send your code.';
      try {
        await client.sendPhoneCode(normalized, 'phone-recaptcha');
        if (signal.aborted) return;
        sentNumber = normalized;
        resendAt = Date.now() + 60000;
        numberForm.hidden = true;
        codeForm.hidden = false;
        code.value = '';
        status.textContent = `A verification code was sent to ${sentNumber}.`;
      } catch (reason) { status.textContent = 'Your code could not be sent.'; showError(reason); }
      finally { busy = false; controls(); if (!signal.aborted && !codeForm.hidden) code.focus(); }
    }
    numberForm.addEventListener('submit', event => { event.preventDefault(); sendCode(number.value); });
    resend.addEventListener('click', () => sendCode(sentNumber));
    change.addEventListener('click', async () => {
      if (busy) return;
      client.cancelPhone();
      sentNumber = '';
      code.value = '';
      codeForm.hidden = true;
      numberForm.hidden = false;
      error.hidden = true;
      status.textContent = 'Enter the number you’d like to use.';
      controls();
      number.focus();
    });
    codeForm.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy || !sentNumber) return;
      busy = true;
      error.hidden = true;
      controls();
      status.textContent = 'Checking your code…';
      try {
        await api.loginWithProvider(() => client.confirmPhoneCode(code.value.trim()), { signal });
        if (!signal.aborted) onSignedIn();
      } catch (reason) { showError(reason); status.textContent = 'Please try again or request a new code.'; }
      finally { busy = false; controls(); }
    });
    try {
      const ready = await getClient();
      if (signal.aborted) return;
      client = ready;
      await client.preparePhone('phone-recaptcha');
      if (signal.aborted) return;
      status.textContent = 'Enter your phone number to get started.';
      busy = false;
      controls();
      timer = setInterval(controls, 1000);
    } catch (reason) {
      if (signal.aborted) return;
      showError(reason);
      status.textContent = 'Phone sign-in is unavailable. You can use another sign-in method.';
      el('phone-retry').hidden = false;
      client?.cancelPhone();
    }
  } };
}
