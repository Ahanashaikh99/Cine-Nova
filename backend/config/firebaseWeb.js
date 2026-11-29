'use strict';
const { AuthError } = require('../services/authService');

function authDomain(env = process.env) {
  const project = env.FIREBASE_PROJECT_ID?.trim();
  const domain = env.FIREBASE_AUTH_DOMAIN?.trim() || (project ? `${project}.firebaseapp.com` : '');
  return /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(domain) ? domain : null;
}

function browserAuthConfig(env = process.env) {
  const apiKey = env.FIREBASE_WEB_API_KEY?.trim();
  const projectId = env.FIREBASE_PROJECT_ID?.trim();
  const domain = authDomain(env);
  if (!apiKey || !projectId || !domain) {
    throw new AuthError(503, 'SOCIAL_AUTH_NOT_CONFIGURED', 'Social sign-in is not configured on the server');
  }
  // Firebase web configuration is public. Never return Admin credentials or other environment fields.
  return { apiKey, projectId, authDomain: domain, ...(env.FIREBASE_APP_ID?.trim() ? { appId: env.FIREBASE_APP_ID.trim() } : {}) };
}

function webContentSecurityPolicy(env = process.env) {
  const domain = authDomain(env);
  const origin = domain ? ` https://${domain}` : '';
  return "default-src 'self'; script-src 'self' https://www.gstatic.com/firebasejs/13.4.0/ https://www.gstatic.com/recaptcha/ https://www.google.com/recaptcha/ https://www.recaptcha.net/recaptcha/ https://apis.google.com; style-src 'self' 'unsafe-inline'; img-src 'self' https://image.tmdb.org; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://www.google.com/recaptcha/ https://www.recaptcha.net/recaptcha/ https://recaptchaenterprise.googleapis.com" + origin + "; frame-src 'self' https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/ https://www.recaptcha.net/recaptcha/" + origin + "; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
}
module.exports = { authDomain, browserAuthConfig, webContentSecurityPolicy };
