// auth.js: "Sign in with Google" and the app session token.
//
// Google's button gives us an ID token; the back end verifies it and returns an
// app session token, which we keep in localStorage so the phone stays signed in.

import { CONFIG } from './config.js';

const KEY = 'rt.session';

// localStorage can be blocked (private mode, some in-app browsers): never let it crash the app.
let memorySession = null;

export function getSession() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* fall through to memory */ }
  return memorySession;
}

export function getToken() {
  const s = getSession();
  return s ? s.token : null;
}

export function saveSession(session) {
  memorySession = session;
  try { localStorage.setItem(KEY, JSON.stringify(session)); } catch { /* memory only */ }
}

export function clearSession() {
  memorySession = null;
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

/** Wait for Google's script (loaded async in index.html). */
function waitForGoogle(timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    (function check() {
      if (window.google?.accounts?.id) return resolve(window.google.accounts.id);
      if (Date.now() - started > timeoutMs) return reject(new Error('Google sign-in did not load. Check your connection or content blockers.'));
      setTimeout(check, 100);
    })();
  });
}

/**
 * Render the Google button into `container`. When the user signs in, `onIdToken`
 * is called with Google's ID token (the caller then sends it to the `login` action).
 */
export async function renderSignInButton(container, onIdToken) {
  const gid = await waitForGoogle();
  gid.initialize({
    client_id: CONFIG.OAUTH_CLIENT_ID,
    callback: (response) => onIdToken(response.credential),
    auto_select: false,
    cancel_on_tap_outside: true,
  });
  container.replaceChildren();
  gid.renderButton(container, { type: 'standard', theme: 'filled_blue', size: 'large', text: 'signin_with', shape: 'pill', width: 280 });
}

/** Stop Google auto-selecting this account next time (used on sign-out). */
export function disableGoogleAutoSelect() {
  try { window.google?.accounts?.id?.disableAutoSelect(); } catch { /* ignore */ }
}
