// api.js: the ONLY file that talks to the back end.
//
// Every call is a POST with a text/plain JSON body and no custom headers, which
// keeps it a CORS "simple request" that Apps Script can answer from GitHub Pages.
// Apps Script always returns HTTP 200, so success/failure is read from the body.

import { CONFIG } from './config.js';
import { getToken, clearSession } from './auth.js';

export class ApiError extends Error {
  constructor(code, message, extra) {
    super(message);
    this.code = code;
    this.extra = extra;
  }
}

/** Timing of the most recent call, in milliseconds (used by the spike page). */
export let lastCallMs = 0;

/**
 * Call a back-end action. Resolves with `data`, or throws ApiError.
 * On AUTH_REQUIRED the stored session is cleared and an 'auth-required' event fires.
 */
export async function api(action, payload = {}, { timeoutMs = 30000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();

  let res;
  try {
    res = await fetch(CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token: getToken(), payload }),
      redirect: 'follow',
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err.name === 'AbortError') throw new ApiError('TIMEOUT', 'The server took too long. Check your signal and try again.');
    // A CORS failure also lands here. The usual cause is a deployment set to
    // "Anyone with a Google account" instead of "Anyone".
    throw new ApiError('NETWORK', 'Could not reach the server. Check your signal (or the deployment\'s "Who has access" setting).');
  } finally {
    lastCallMs = Math.round(performance.now() - started);
  }
  clearTimeout(timer);

  let body;
  try {
    body = await res.json();
  } catch {
    throw new ApiError('SERVER_ERROR', 'The server sent an unexpected reply. Is API_URL the /exec URL?');
  }

  if (!body.ok) {
    const e = body.error || {};
    if (e.code === 'AUTH_REQUIRED') {
      clearSession();
      window.dispatchEvent(new CustomEvent('auth-required'));
    }
    throw new ApiError(e.code || 'SERVER_ERROR', e.message || 'Unknown server error.', e.extra);
  }
  return body.data;
}
