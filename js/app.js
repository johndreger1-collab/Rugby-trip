// app.js: start-up, sign-in, and switching between the Map | List | Trip tabs.
// Tabs: Map | List | Route | Trip.

import { isConfigured } from './config.js';
import { api } from './api.js';
import { getSession, saveSession, clearSession, renderSignInButton, disableGoogleAutoSelect } from './auth.js';
import { el, $, toast, withBusy } from './ui.js';
import { state, on, loadSettings, loadTrips, loadCriteria, loadCheckIns, loadRoutes, selectTrip, reloadPlaces, startLocationWatch, stopLocationWatch, startPolling, stopPolling, outbox, flushOutbox, loadSnapshot, clearSnapshot, refreshFromServer } from './store.js';
import { initMapScreen } from './map-screen.js';
import { initListScreen } from './list-screen.js';
import { initTripScreen } from './trip-screen.js';
import { initRouteScreen } from './route-screen.js';
import { openGetMeHome } from './home.js';
import { openTripEditor } from './trip-edit.js';

const TABS = ['map', 'list', 'route', 'trip'];
let mapScreen = null;
let screensBuilt = false;

// ---------- sign-in ----------

function showSignIn(message) {
  stopLocationWatch();
  stopPolling();
  $('#tabbar').hidden = true;
  $('#btn-refresh').hidden = true;
  $('#btn-home').hidden = true;
  TABS.forEach((t) => { $(`#screen-${t}`).hidden = true; });
  const screen = $('#screen-signin');
  screen.hidden = false;
  const slot = el('div', { class: 'signin-slot' });
  const msg = el('p', { class: message ? 'warn-line' : 'muted', role: message ? 'alert' : null }, message || 'Sign in with the Google account your trip owner added.');
  screen.replaceChildren(el('div', { class: 'signin card stack' },
    el('h1', {}, 'Rugby Trip'),
    el('p', {}, 'Shared places, ratings and routes for match weekends.'),
    msg, slot));
  renderSignInButton(slot, onIdToken).catch((err) => { msg.textContent = err.message; msg.className = 'warn-line'; });
}

async function onIdToken(idToken) {
  try {
    saveSession(await api('login', { idToken }));
    await startSignedIn();
  } catch (err) {
    console.error(err); // keeps the stack for debugging; the person sees the message
    showSignIn(err.message);
  }
}

async function signOut() {
  if (outbox.size) {
    await flushOutbox().catch(() => {});
    if (outbox.size && !confirm(`${outbox.size} change${outbox.size === 1 ? ' has' : 's have'} not been sent yet (no signal). Sign out and lose ${outbox.size === 1 ? 'it' : 'them'}?`)) return;
  }
  try { await api('logout'); } catch { /* sign out locally anyway */ }
  clearSession();
  clearSnapshot(); // the trip copy on this phone goes with the account
  outbox.remove(() => true);
  disableGoogleAutoSelect();
  location.hash = '';
  showSignIn('Signed out.');
}

// ---------- signed in ----------

async function startSignedIn() {
  $('#screen-signin').hidden = true;
  // Offline mode: open at once from the trip copy saved on this phone, then refresh
  // in the background. With no signal the app keeps working from the copy.
  const savedAt = loadSnapshot(getSession()?.email);
  if (savedAt) {
    showApp();
    refreshFromServer().catch((err) => {
      if (err.code === 'AUTH_REQUIRED') return; // the sign-in screen takes over
      state.sync = { ...state.sync, ok: false, failures: Math.max(2, state.sync.failures) };
      updateSyncStatus();
      toast(`Offline: showing what this phone saved ${timeAgoShort(savedAt)}.`, 'info', 6000);
    });
    return;
  }
  $('#app-loading').hidden = false;
  try {
    state.me = await api('whoAmI');
    await Promise.all([loadSettings(), loadTrips(), loadCriteria()]);
    await selectTrip();
  } finally {
    $('#app-loading').hidden = true;
  }
  showApp();
}

function timeAgoShort(iso) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 2) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `on ${new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
}

function showApp() {
  buildScreens();
  updateHeader();
  updateSyncStatus();
  $('#tabbar').hidden = false;
  $('#btn-refresh').hidden = false;
  $('#btn-home').hidden = !state.trip;
  startLocationWatch();
  startPolling(); // live sync every RefreshSeconds
  showTab(currentTab());
  if (!state.trip) showTab('trip');
}

function buildScreens() {
  if (screensBuilt) return;
  screensBuilt = true;
  mapScreen = initMapScreen($('#screen-map'));
  initListScreen($('#screen-list'), {
    onShowOnMap: (place, switchTab = true) => { if (switchTab) showTab('map'); },
  });
  initRouteScreen($('#screen-route'), {
    onShowOnMap: () => { showTab('map'); requestAnimationFrame(() => mapScreen?.fitRoute()); },
  });
  initTripScreen($('#screen-trip'), { onSignOut: signOut });
}

function updateHeader() {
  const t = state.trip;
  $('#trip-title').textContent = t ? t.city : 'Rugby Trip';
  $('#trip-sub').textContent = t ? (t.fixture || (t.startDate ? t.startDate : '')) : 'No trip selected';
}

// ---------- offline status in the top bar ----------
// Quiet when all is well. "⚠ Offline" after two failed refreshes (or when the phone
// says so), with how many changes are waiting; "↻ Sending" while they go.
function updateSyncStatus() {
  const box = $('#sync-status');
  const offline = navigator.onLine === false || state.sync.failures >= 2;
  const waiting = outbox.size;
  box.hidden = !offline && !waiting;
  box.textContent = offline
    ? `⚠ Offline${waiting ? ` · ${waiting} waiting` : ''}`
    : `↻ Sending ${waiting}…`;
  box.title = offline ? 'No connection to the server. Changes you make are kept on this phone and sent when you are back online.' : '';
}

// ---------- tabs ----------

function currentTab() {
  const h = location.hash.replace('#', '');
  return TABS.includes(h) ? h : 'map';
}

function showTab(tab) {
  TABS.forEach((t) => {
    $(`#screen-${t}`).hidden = t !== tab;
    $(`#tab-${t}`).setAttribute('aria-current', t === tab ? 'page' : 'false');
  });
  if (location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`);
  // Leaflet must re-measure when its screen becomes visible.
  if (tab === 'map') requestAnimationFrame(() => mapScreen?.refreshSize());
}

// ---------- refresh ----------

async function refresh(btn) {
  await withBusy(btn, async () => {
    await Promise.all([reloadPlaces(), loadSettings(), loadCriteria(), loadCheckIns(), loadRoutes()]);
  });
}

document.addEventListener('visibilitychange', () => {
  if (!state.me) return;
  if (document.visibilityState === 'visible') {
    // Back from Google Maps (or the lock screen): poll straight away rather than wait up to 20 s.
    startPolling();
    startLocationWatch();
  } else {
    stopPolling();       // no server calls while hidden
    stopLocationWatch(); // no location use while hidden
  }
});

// ---------- start ----------

async function start() {
  window.__appStarted = true; // tells the start-up check in index.html the code loaded
  // Offline mode: the service worker keeps the app's files so it opens with no signal.
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((err) => console.warn('offline files not available:', err.message));
  TABS.forEach((t) => $(`#tab-${t}`).addEventListener('click', () => showTab(t)));
  window.addEventListener('hashchange', () => { if (state.me) showTab(currentTab()); });
  $('#btn-refresh').addEventListener('click', (e) => refresh(e.currentTarget));
  // Get Me Home: always one tap away, on every tab (section 7).
  $('#btn-home').addEventListener('click', () => {
    if (!state.trip) return;
    startLocationWatch();
    openGetMeHome({ onSetLodging: () => openTripEditor({ focus: 'lodging' }) });
  });
  window.addEventListener('auth-required', () => { state.me = null; showSignIn('Your session ended. Please sign in again.'); });
  on('trip', updateHeader);
  on('tripinfo', updateHeader);
  on('trip', () => { if (state.me) $('#btn-home').hidden = !state.trip; });
  on('sync', updateSyncStatus);
  on('outbox', updateSyncStatus);
  window.addEventListener('online', updateSyncStatus);
  window.addEventListener('offline', updateSyncStatus);
  on('trip', () => startPolling()); // new trip: fetch its version and check-ins now

  if (!isConfigured()) {
    showSignIn('This copy of the app is not set up yet: js/config.js still needs the Apps Script URL and Client ID.');
    return;
  }
  if (getSession()) {
    try {
      await startSignedIn();
      return;
    } catch (err) {
      if (err.code !== 'AUTH_REQUIRED') toast(err.message, 'error', 8000);
    }
  }
  showSignIn();
}

start();
