const SESSION_KEY = 'cinenova.session';

export class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

export function createApi({ fetchImpl = globalThis.fetch.bind(globalThis), storage, now = Date.now } = {}) {
  if (storage === undefined) {
    try { storage = globalThis.sessionStorage; } catch { storage = null; }
  }
  let session = null;
  let revision = 0;
  let refreshing = null;
  try { session = JSON.parse(storage.getItem(SESSION_KEY) || 'null'); } catch { /* Storage may be disabled. */ }
  if (!session?.idToken || !session?.refreshToken || !Number.isFinite(session?.expiresAt)) session = null;
  function save(value) {
    session = value;
    try { if (value) storage.setItem(SESSION_KEY, JSON.stringify(value)); else storage.removeItem(SESSION_KEY); } catch { /* An in-memory session still works. */ }
  }
  async function send(path, { method = 'GET', body, signal, token, timeout = 20000 } = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), timeout);
    try {
      const response = await fetchImpl(`/api${path}`, { method, signal: controller.signal,
        headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      if (response.status === 204) return null;
      let data;
      try { data = await response.json(); } catch { throw new ApiError(response.status || 502, 'INVALID_RESPONSE', 'The server returned an unexpected response.'); }
      if (!response.ok) throw new ApiError(response.status, data.error?.code || 'REQUEST_FAILED', typeof data.error === 'string' ? data.error : data.error?.message || data.message || 'Request failed');
      return data;
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error instanceof ApiError) throw error;
      throw new ApiError(controller.signal.aborted ? 504 : 0, 'CONNECTION_FAILED', 'Unable to reach the server.');
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  }
  async function refresh() {
    if (!session) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    if (!refreshing) {
      const current = session;
      const started = revision;
      const work = send('/auth/refresh', { method: 'POST', body: { refreshToken: current.refreshToken } }).then(data => {
        if (revision !== started || session !== current) throw new ApiError(401, 'SESSION_CHANGED', 'Please sign in again.');
        save({ ...current, ...data, expiresAt: now() + data.expiresIn * 1000 });
      }).catch(error => {
        if (error.status === 401 && revision === started && session === current) save(null);
        throw error;
      }).finally(() => { if (refreshing === work) refreshing = null; });
      refreshing = work;
    }
    await refreshing;
  }
  return {
    getSession: () => session ? { uid: session.uid, email: session.email, ...(session.phoneNumber ? { phoneNumber: session.phoneNumber } : {}) } : null,
    async login(mode, email, password) {
      const started = ++revision;
      const data = await send(`/auth/${mode}`, { method: 'POST', body: { email, password } });
      if (started === revision) save({ ...data, expiresAt: now() + data.expiresIn * 1000 });
    },
    async loginWithProvider(signIn, { signal } = {}) {
      const started = ++revision;
      signal?.throwIfAborted();
      const data = await signIn();
      signal?.throwIfAborted();
      if (typeof data.idToken !== 'string' || !data.idToken || typeof data.refreshToken !== 'string' || !data.refreshToken || !Number.isFinite(data.expiresAt) || data.expiresAt <= now()) {
        throw new ApiError(401, 'INVALID_CREDENTIALS', 'Unable to verify the sign-in session.');
      }
      // Only server-verified Firebase identities can become application sessions.
      const profile = await send('/auth/me', { token: data.idToken, signal });
      signal?.throwIfAborted();
      if (started !== revision) throw new ApiError(401, 'SESSION_CHANGED', 'Please sign in again.');
      if (typeof profile.uid !== 'string' || !profile.uid) throw new ApiError(502, 'INVALID_RESPONSE', 'Unable to verify the account.');
      save({ uid: profile.uid, email: profile.email, phoneNumber: profile.phoneNumber, idToken: data.idToken, refreshToken: data.refreshToken, expiresAt: data.expiresAt });
    },
    async logout() {
      try { if (session) await this.request('/auth/logout', { method: 'POST', auth: true }); }
      finally { revision++; save(null); refreshing = null; }
    },
    async request(path, options = {}) {
      if (!options.auth) return send(path, options);
      const started = revision;
      if (!session) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
      if (session.expiresAt <= now() + 30000) await refresh();
      if (started !== revision || !session) throw new ApiError(401, 'SESSION_CHANGED', 'Please sign in again.');
      try { return await send(path, { ...options, token: session.idToken }); }
      catch (error) {
        // A TMDb session failure must not refresh or discard the Firebase session.
        if (error.status !== 401 || error.code !== 'UNAUTHENTICATED' || started !== revision) throw error;
        await refresh();
        if (!session || started !== revision) throw error;
        return send(path, { ...options, token: session.idToken });
      }
    },
  };
}

export function friendlyError(error) {
  if (error.code === 'REVIEW_INDEX_REQUIRED') return 'Reviews are temporarily unavailable while the database is being prepared. Please try again shortly.';
  if (error.code === 'REVIEW_STORAGE_UNAVAILABLE') return 'Your reviews could not be loaded right now. Please try again shortly.';
  if (error.code === 'AUTH_NOT_CONFIGURED') return 'Email sign-in is not available yet. Please try again later.';
  if (error.code === 'LIBRARY_NOT_CONFIGURED') return 'Saved collections are unavailable because the account database has not been enabled. Contact the site administrator.';
  if (error.code === 'LIBRARY_ACCESS_DENIED') return 'The server cannot access your saved collection. Contact the site administrator.';
  if (error.code === 'LIBRARY_UNAVAILABLE') return 'Your collection is temporarily unavailable. Please try again shortly.';
  if (error.code === 'EMAIL_EXISTS') return 'An account already uses this email. Try signing in.';
  if (error.code === 'INVALID_CREDENTIALS') return 'Your email, password, or session could not be verified. Please try again.';
  if (error.status === 401) return 'Please sign in again.';
  if (error.status === 429) return 'A few too many requests. Give it a moment and try again.';
  if (error.status === 503) return 'This feature is not available right now. Please try again later.';
  if (error.status === 404) return 'We couldn’t find this title. Try another search.';
  if (error.status >= 500 || !error.status) return 'We couldn’t load this just now. Please check your connection and try again.';
  return error.message || 'Something went wrong. Please try again.';
}
