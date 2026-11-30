// Load only the authentication SDK, and only when the sign-in dialog is opened.
const loadSdk = async () => {
  const [app, auth] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js'),
  ]);
  return { ...app, ...auth };
};

export async function createSocialAuth(config, sdkLoader = loadSdk) {
  const sdk = await sdkLoader();
  const app = sdk.initializeApp(config, 'cine-nova-social');
  const auth = sdk.initializeAuth(app, {
    persistence: sdk.inMemoryPersistence,
    popupRedirectResolver: sdk.browserPopupRedirectResolver,
  });
  auth.languageCode = 'en';
  let verifier;
  let confirmation;
  let phoneRevision = 0;
  function clearVerifier() { verifier?.clear(); verifier = null; }
  async function tokensForUser(user) {
    try {
      const token = await user.getIdTokenResult();
      return { idToken: token.token, refreshToken: user.refreshToken, expiresAt: Date.parse(token.expirationTime) };
    } finally { await sdk.signOut(auth); }
  }
  return {
    async signIn(name) {
      if (name !== 'google') throw new Error('Unsupported sign-in provider');
      const provider = new sdk.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      try {
        // Invoke the popup directly from the click handler to preserve browser user activation.
        const { user } = await sdk.signInWithPopup(auth, provider);
        const token = await user.getIdTokenResult();
        return { idToken: token.token, refreshToken: user.refreshToken, expiresAt: Date.parse(token.expirationTime) };
      } finally {
        // The application owns its tab-scoped session; the SDK must not keep a second session.
        await sdk.signOut(auth);
      }
    },
    async preparePhone(container) {
      clearVerifier();
      verifier = new sdk.RecaptchaVerifier(auth, container, { size: 'compact' });
      await verifier.render();
    },
    async sendPhoneCode(number, container) {
      const normalized = normalizePhoneNumber(number);
      const started = ++phoneRevision;
      confirmation = null;
      if (!verifier) verifier = new sdk.RecaptchaVerifier(auth, container, { size: 'compact' });
      const current = verifier;
      try {
        const result = await sdk.signInWithPhoneNumber(auth, normalized, current);
        if (started !== phoneRevision) throw Object.assign(new Error('Sign-in cancelled'), { code: 'PHONE_CANCELLED' });
        confirmation = result;
      } finally {
        if (verifier === current) clearVerifier();
      }
    },
    async confirmPhoneCode(code) {
      if (!/^\d{6}$/.test(code)) throw Object.assign(new Error('Invalid code'), { code: 'auth/invalid-verification-code' });
      if (!confirmation) throw Object.assign(new Error('Request a new code'), { code: 'auth/session-expired' });
      const started = phoneRevision;
      const { user } = await confirmation.confirm(code);
      if (started !== phoneRevision) {
        await sdk.signOut(auth);
        throw Object.assign(new Error('Sign-in cancelled'), { code: 'PHONE_CANCELLED' });
      }
      confirmation = null;
      return tokensForUser(user);
    },
    cancelPhone() { phoneRevision++; confirmation = null; clearVerifier(); },
  };
}

export function normalizePhoneNumber(value) {
  const input = String(value || '').trim();
  const normalized = input.replace(/[\s()-]/g, '');
  if (!/^[+\d\s()-]+$/.test(input) || !/^\+[1-9]\d{7,14}$/.test(normalized)) {
    throw Object.assign(new Error('Include a valid country code'), { code: 'auth/invalid-phone-number' });
  }
  return normalized;
}

export function socialAuthError(error) {
  const messages = {
    'auth/popup-closed-by-user': 'Sign-in was cancelled. You can try again whenever you’re ready.',
    'auth/cancelled-popup-request': 'Another sign-in window is already open. Please finish there first.',
    'auth/popup-blocked': 'Allow pop-ups for this site, then choose Google again.',
    'auth/account-exists-with-different-credential': 'This email already uses another sign-in method. Please sign in with your original method.',
    'auth/operation-not-allowed': 'This sign-in method is not available yet. Please use another method.',
    'auth/unauthorized-domain': 'Social sign-in is not enabled for this website address yet.',
    'auth/network-request-failed': 'Unable to reach the sign-in service. Check your connection and try again.',
    'auth/invalid-api-key': 'The sign-in service is not configured correctly yet.',
    'auth/user-disabled': 'This account is unavailable. Please contact support.',
    'auth/invalid-phone-number': 'Enter a phone number with its country code, such as +82 10 1234 5678.',
    'auth/invalid-verification-code': 'That code is not valid. Enter the six digits from your SMS and try again.',
    'auth/code-expired': 'Your code has expired. Request a new code to continue.',
    'auth/session-expired': 'Request a new verification code to continue.',
    'auth/captcha-check-failed': 'Verification could not be completed. Please try the reCAPTCHA again.',
    'auth/missing-app-credential': 'Please complete the reCAPTCHA and try again.',
    'auth/too-many-requests': 'Too many attempts. Wait a while before requesting another code.',
    'auth/quota-exceeded': 'SMS sign-in is temporarily unavailable. Please use Google or email.',
    'auth/billing-not-enabled': 'SMS sign-in has not been enabled for this site yet. Please use Google or email.',
    'auth/invalid-app-credential': 'Phone verification is not available on this website address. Please use Google or email.',
    PHONE_CANCELLED: 'Phone sign-in was cancelled. Start again when you’re ready.',
    SOCIAL_AUTH_NOT_CONFIGURED: 'Google and phone sign-in are not available until authentication is configured.',
  };
  return messages[error.code] || 'Unable to complete sign-in. Please try again or use email.';
}
