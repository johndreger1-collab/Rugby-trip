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

// Calls that only read: safe to repeat automatically if the first try times out
// or the connection drops. Writes are never repeated (they could save twice).
const READ_ONLY = new Set(['ping', 'whoAmI', 'getMyTrips', 'getTrip', 'getPlaces', 'getSettings', 'getCriteria',
  'getRatings', 'getCheckIns', 'poll', 'geocodePlace', 'resolveMapsLink']);

/**
 * Call a back-end action. Resolves with `data`, or throws ApiError.
 * Read-only calls get one automatic retry on a timeout or dropped connection.
 * On AUTH_REQUIRED the stored session is cleared and an 'auth-required' event fires.
 */
export async function api(action, payload = {}, { timeoutMs = 30000 } = {}) {
  try {
    return await callOnce(action, payload, timeoutMs);
  } catch (err) {
    if (!READ_ONLY.has(action) || (err.code !== 'TIMEOUT' && err.code !== 'NETWORK')) throw err;
    console.warn(`api: ${action} failed (${err.code}), retrying once`);
    await new Promise((r) => setTimeout(r, 1000));
    return callOnce(action, payload, timeoutMs);
  }
}

async function callOnce(action, payload, timeoutMs) {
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
    // The action name in brackets says which server call was slow (useful when reporting a problem).
    if (err.name === 'AbortError') throw new ApiError('TIMEOUT', `The server took too long (${action}). Check your signal and try again.`);
    // A CORS failure also lands here. The usual cause is a deployment set to
    // "Anyone with a Google account" instead of "Anyone".
    if (navigator.onLine === false) throw new ApiError('NETWORK', 'You are offline. This needs signal; try again when you are back online.');
    throw new ApiError('NETWORK', `Could not reach the server (${action}). Check your signal (or the deployment's "Who has access" setting).`);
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
