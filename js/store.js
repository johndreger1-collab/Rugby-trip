// store.js: the app's shared state and data loading. Screens read from `state`
// and re-render when told to via on(event, fn). Only this file and the forms
// call the API for trip/place data.

import { api } from './api.js';
import { CONFIG } from './config.js';
import { haversineMeters, walkMinutesEstimate, formatWalk } from './geo.js';
import { toast } from './ui.js';
import { createOutbox, uuid, isNetworkError } from './outbox.js';

export const CATEGORY_LABELS = {
  Pub: 'Pub', Restaurant: 'Restaurant', Grab_and_Go: 'Grab&Go', Cocktails: 'Cocktails',
  Whisky_Bar: 'Whisky Bar', Tasting: 'Tastings', Sight: 'Sights', Anchor: 'Anchor',
};
/** Filter chips, in the order the spec lists them. Anchors are always shown. */
export const FILTER_CATEGORIES = ['Pub', 'Restaurant', 'Grab_and_Go', 'Cocktails', 'Whisky_Bar', 'Tasting', 'Sight'];
export const ALL_CATEGORIES = [...FILTER_CATEGORIES, 'Anchor'];

const TRIP_KEY = 'rt.tripId';
const FILTER_KEY = 'rt.filters';
const VIEW_KEY = 'rt.scoreView';
const NEARBY_KEY = 'rt.nearby';
const ROUTE_KEY = 'rt.routeId';
const SHOW_ROUTE_KEY = 'rt.showRoute';
const PALETTE_KEY = 'rt.palette';

export const state = {
  me: null,            // { email, displayName, isAppOwner }
  settings: null,      // from getSettings
  trips: [],           // getMyTrips
  trip: null,          // getTrip (with members)
  places: [],          // getPlaces (with derived status / scores)
  criteria: {},        // getCriteria: { Pub: [{ key, label, weight }], ... }
  scoreView: loadSaved(VIEW_KEY, 'both'), // which score drives pins and the list: both | mine | mate
  placesLoadedAt: null,
  filters: { categories: new Set(loadSaved(FILTER_KEY, [])) },
  sort: 'score',       // list sort: score | distance | status | name
  myPos: null,         // { lat, lng, accuracy }
  locationError: null,
  nearbyMinutes: loadSaved(NEARBY_KEY, 0), // 0 = off; else only places within ~N min walk
  checkIns: [],        // every check-in in the trip (incl. UNDO rows), oldest first
  version: null,       // the trip version from the last poll
  sync: { ok: true, lastAt: null, failures: 0 },
  routes: [],          // getRoutes: [{ routeId, name, updatedAt, stops: [{ placeId, visited, note, plannedArrival }] }]
  activeRouteId: loadSaved(ROUTE_KEY, null),
  showRoute: loadSaved(SHOW_ROUTE_KEY, true), // draw the active route on the map
  palette: loadSaved(PALETTE_KEY, 'standard'),  // 'standard' | 'cb' (colour-blind friendly), per phone
  matchPreview: false,  // per phone, not saved: try match-day mode before the day
  matchFilters: { nearGround: false, easyIn: false },
};

// ---------- tiny event bus ----------
const listeners = {};
/** Subscribe; returns a function that unsubscribes. */
export function on(event, fn) {
  (listeners[event] ||= []).push(fn);
  return () => { listeners[event] = listeners[event].filter((f) => f !== fn); };
}
export function emit(event, detail) { (listeners[event] || []).forEach((fn) => fn(detail)); }

function loadSaved(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* per-device convenience only */ }
}

// ---------- settings ----------

export function setting(key, fallback) {
  return state.settings && state.settings[key] !== undefined ? state.settings[key] : fallback;
}

export function thresholds() {
  return {
    red: setting('ScoreRed', CONFIG.SCORE_THRESHOLDS.red),
    amber: setting('ScoreAmber', CONFIG.SCORE_THRESHOLDS.amber),
    lightGreen: setting('ScoreLightGreen', CONFIG.SCORE_THRESHOLDS.lightGreen),
  };
}

export async function loadSettings() {
  state.settings = await api('getSettings');
  emit('settings');
}

export async function loadCriteria() {
  state.criteria = await api('getCriteria', {});
  emit('criteria');
}

// ---------- scores: Mine / Mate / Both ----------

export const me = () => (state.me?.email || '').toLowerCase();

/** My latest per-person entry for a place, or null. */
export function myEntry(p) {
  return (p.personScores || []).find((s) => s.email.toLowerCase() === me()) || null;
}

/** The score the current view shows: blended (Both), mine (Mine) or the others' mean (Mate). */
export function displayedScore(p) {
  if (state.scoreView === 'mine') return myEntry(p)?.score ?? null;
  if (state.scoreView === 'mate') {
    const others = (p.personScores || []).filter((s) => s.email.toLowerCase() !== me() && s.score !== null).map((s) => s.score);
    return others.length ? Math.round(others.reduce((a, b) => a + b, 0) / others.length) : null;
  }
  return p.blendedScore;
}

/** Label for the "Mate" option: your mate's name when there are two of you, else "Others". */
export function mateLabel() {
  const others = (state.trip?.members || []).filter((m) => m.email.toLowerCase() !== me());
  return others.length === 1 ? others[0].displayName : 'Others';
}

export function setScoreView(view) {
  state.scoreView = view;
  save(VIEW_KEY, view);
  emit('filters');
}

/** Mean "desire to try" (1-4) across members, or null. */
export function desireAverage(p) {
  const vals = Object.values(p.desireToTry || {}).map(Number).filter((n) => n >= 1 && n <= 4);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

// ---------- desire to try: instant on screen, saved via the outbox ----------
// Each tap updates the screen at once. The outbox keeps only the LAST tap per
// place (key), sends it when it can, and survives having no signal.

export function setDesire(placeId, value) {
  const p = placeById(placeId);
  if (!p) return;
  applyMyDesire(p, value);
  emit('places');
  outbox.add('desire', { placeId, value }, { key: `desire:${placeId}`, label: '"Want to try"' });
}

function applyMyDesire(p, value) {
  const map = { ...(p.desireToTry || {}) };
  if (value === null) delete map[me()]; else map[me()] = value;
  p.desireToTry = map;
}

/** After a reload, keep changes still waiting to be sent, so the screen does not flick back. */
function reapplyPending() {
  for (const e of outbox.items) {
    if (e.kind === 'desire') { const p = placeById(e.payload.placeId); if (p) applyMyDesire(p, e.payload.value); }
    if (e.kind === 'rating') applyLocalRating(e.payload);
  }
}

// ---------- trips ----------

export async function loadTrips() {
  state.trips = await api('getMyTrips');
  emit('trips');
  return state.trips;
}

/** Pick the remembered trip, else the only/newest one. Returns the trip or null. */
export async function selectTrip(tripId) {
  const wanted = tripId || loadSaved(TRIP_KEY, null);
  const chosen = state.trips.find((t) => t.tripId === wanted) || state.trips[0] || null;
  if (!chosen) { state.trip = null; state.places = []; emit('trip'); emit('places'); return null; }
  save(TRIP_KEY, chosen.tripId);
  state.trip = await api('getTrip', { tripId: chosen.tripId });
  state.version = null;
  state.checkIns = [];
  emit('trip');
  // Check-ins and routes are not needed to draw the map, so a slow load must not
  // hold it up; the 20-second refresh fills them in if these fail.
  state.routes = [];
  loadCheckIns().catch((err) => console.warn('check-ins will load on the next refresh:', err.message));
  loadRoutes().catch((err) => console.warn('routes will load on the next refresh:', err.message));
  await reloadPlaces();
  return state.trip;
}

export function cityName() {
  return state.trip ? state.trip.city : '';
}

// ---------- places ----------

export async function reloadPlaces() {
  if (!state.trip) return;
  const tripId = state.trip.tripId;
  const places = await api('getPlaces', { tripId });
  if (state.trip?.tripId !== tripId) return; // trip switched meanwhile
  state.places = places;
  reapplyPending();
  applyLocalStatus(false);
  state.placesLoadedAt = new Date().toISOString();
  emit('places');
}

/** Put a saved place into state without a full reload (derived fields kept or defaulted). */
export function upsertPlace(place) {
  const i = state.places.findIndex((p) => p.placeId === place.placeId);
  const derived = i >= 0
    ? { status: state.places[i].status, personScores: state.places[i].personScores, blendedScore: state.places[i].blendedScore, split: state.places[i].split }
    : { status: 'Want', personScores: [], blendedScore: null, split: false };
  const merged = { ...place, ...derived };
  if (i >= 0) state.places[i] = merged; else state.places.push(merged);
  emit('places');
  return merged;
}

export function placeById(id) {
  return state.places.find((p) => p.placeId === id) || null;
}

export const hasCoords = (p) => p.lat !== null && p.lat !== undefined;

// ---------- filters ----------

export function setCategoryFilter(set) {
  state.filters.categories = set;
  save(FILTER_KEY, [...set]);
  emit('filters');
}

export function setNearby(minutes) {
  state.nearbyMinutes = minutes;
  save(NEARBY_KEY, minutes);
  emit('filters');
}

/**
 * Places that pass the filters. Anchors always pass (they are landmarks, not choices).
 * Nearby on: only places within the estimated walk (when the phone's location is known).
 */
export function filteredPlaces() {
  const cats = state.filters.categories;
  const limit = state.nearbyMinutes;
  const md = matchDay();
  const venue = venuePoint();
  const nearGround = md.active && state.matchFilters.nearGround && venue;
  const easyIn = md.active && state.matchFilters.easyIn;
  return state.places.filter((p) => {
    if (p.category === 'Anchor') return true;
    if (cats.size && !cats.has(p.category)) return false;
    if (limit && state.myPos) { const m = walkMinutes(p); if (m === null || m > limit) return false; }
    if (nearGround) { const m = legMinutes(venue, p); if (m === null || m > NEAR_GROUND_MINUTES) return false; }
    if (easyIn && (p.matchDayTags || []).some((t) => HARD_TO_GET_INTO.includes(t))) return false;
    return true;
  });
}

/** Radius in metres of straight-line distance that matches an N-minute estimated walk. */
export function nearbyRadiusMeters(minutes) {
  return (minutes * setting('WalkMetersPerMinute', CONFIG.WALK_METERS_PER_MINUTE)) / setting('DetourFactor', CONFIG.DETOUR_FACTOR);
}

// ---------- distance ----------

export function distanceMeters(p) {
  if (!state.myPos || !hasCoords(p)) return null;
  return haversineMeters(state.myPos, p);
}

/** Estimated walking minutes from the phone, or null when unknown. */
export function walkMinutes(p) {
  const d = distanceMeters(p);
  if (d === null) return null;
  return walkMinutesEstimate(d, {
    detourFactor: setting('DetourFactor', CONFIG.DETOUR_FACTOR),
    metersPerMinute: setting('WalkMetersPerMinute', CONFIG.WALK_METERS_PER_MINUTE),
  });
}

/** "~8 min" from the phone's location, or '' when unknown. Always an estimate. */
export function walkLabel(p) {
  const m = walkMinutes(p);
  return m === null ? '' : formatWalk(m);
}

// ---------- check-ins ----------

export const DRINK_TYPES = ['PINT', 'WHISKY', 'OTHER_DRINK'];
export const MOODS = ['Fresh', 'Warming up', 'Feeling it', 'Time to eat', 'Winding down'];
const SESSION_HOURS = 12; // "tonight" = the last 12 hours

export async function loadCheckIns() {
  if (!state.trip) return;
  const tripId = state.trip.tripId;
  const list = await api('getCheckIns', { tripId });
  if (state.trip?.tripId !== tripId) return;
  // Keep my check-ins that are still waiting in the outbox (not on the server yet).
  const onServer = new Set(list.map((c) => c.checkInId));
  const waiting = state.checkIns.filter((c) => c.pending && !onServer.has(c.checkInId));
  state.checkIns = [...list, ...waiting].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  emit('checkins');
  applyLocalStatus();
}

function mergeCheckIns(list) {
  const have = new Set(state.checkIns.map((c) => c.checkInId));
  const fresh = list.filter((c) => !have.has(c.checkInId));
  if (!fresh.length) return false;
  state.checkIns = [...state.checkIns, ...fresh].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  return true;
}

/** Check-ins that count: not UNDO rows, and not undone. */
export function activeCheckIns() {
  const undone = new Set(state.checkIns.filter((c) => c.type === 'UNDO').map((c) => c.value));
  return state.checkIns.filter((c) => c.type !== 'UNDO' && !undone.has(c.checkInId));
}

/** Drink/food counts for one person: tonight (last 12 h) and the whole trip, plus the last drink time. */
export function tally(email) {
  const e = email.toLowerCase();
  const cutoff = new Date(Date.now() - SESSION_HOURS * 3600 * 1000).toISOString();
  const mine = activeCheckIns().filter((c) => c.email.toLowerCase() === e);
  const count = (list, type) => list.filter((c) => c.type === type).length;
  const tonight = mine.filter((c) => c.timestamp >= cutoff);
  const drinks = mine.filter((c) => DRINK_TYPES.includes(c.type));
  return {
    tonight: { PINT: count(tonight, 'PINT'), WHISKY: count(tonight, 'WHISKY'), OTHER_DRINK: count(tonight, 'OTHER_DRINK'), FOOD: count(tonight, 'FOOD') },
    tripDrinks: drinks.length,
    lastDrinkAt: drinks.length ? drinks[drinks.length - 1].timestamp : null,
  };
}

/** Latest mood for one person (or null). */
export function moodOf(email) {
  const e = email.toLowerCase();
  const m = activeCheckIns().filter((c) => c.email.toLowerCase() === e && c.type === 'MOOD');
  return m.length ? m[m.length - 1].value : null;
}

/** The place I last checked in at (ARRIVE) in the last 12 hours, unless I left it. */
export function currentPlaceId() {
  const cutoff = new Date(Date.now() - SESSION_HOURS * 3600 * 1000).toISOString();
  const mine = activeCheckIns().filter((c) => c.email.toLowerCase() === me() && (c.type === 'ARRIVE' || c.type === 'LEAVE') && c.timestamp >= cutoff);
  const last = mine[mine.length - 1];
  return last && last.type === 'ARRIVE' ? last.placeId : null;
}

/** My active ARRIVE / SKIP for a place (so the card can offer Undo). */
export function myMark(placeId, type) {
  const list = activeCheckIns().filter((c) => c.placeId === placeId && c.type === type && c.email.toLowerCase() === me());
  return list[list.length - 1] || null;
}

/**
 * Save a check-in. The screen updates at once (status, tally); the server's
 * copy replaces the local one when it arrives. Returns the saved check-in.
 */
export async function logCheckIn(type, { placeId = '', value = '' } = {}) {
  // UNDO of something that never left the phone: just take it out of the queue.
  if (type === 'UNDO' && outbox.remove((e) => e.kind === 'checkin' && e.payload.checkInId === value)) {
    state.checkIns = state.checkIns.filter((c) => c.checkInId !== value);
    emit('checkins');
    applyLocalStatus();
    return { checkInId: null, type, value, pending: true };
  }
  const pos = state.myPos;
  const local = {
    checkInId: uuid(), tripId: state.trip.tripId, email: me(), placeId: type === 'UNDO' ? (state.checkIns.find((c) => c.checkInId === value)?.placeId || '') : placeId,
    type, value, timestamp: new Date().toISOString(), lat: pos ? pos.lat : null, lng: pos ? pos.lng : null, pending: true,
  };
  // Shown at once (tally, status, Undo all work offline); the outbox sends it with the same ID and tap time.
  state.checkIns = [...state.checkIns, local].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  emit('checkins');
  if (['ARRIVE', 'SKIP', 'UNDO', 'LEAVE'].includes(type)) applyLocalStatus();
  outbox.add('checkin', {
    tripId: local.tripId, type, placeId: local.placeId, value, lat: local.lat, lng: local.lng,
    checkInId: local.checkInId, timestamp: local.timestamp,
  }, { label: type === 'MOOD' ? 'mood' : type.toLowerCase().replace('_', ' ') });
  return local;
}

/** Re-derive Want / Been / Skipped from check-ins + ratings (same rule as the server, section 5.2). */
function applyLocalStatus(notify = true) {
  const active = activeCheckIns();
  for (const p of state.places) {
    const arrived = active.some((c) => c.placeId === p.placeId && c.type === 'ARRIVE');
    const skipped = active.some((c) => c.placeId === p.placeId && c.type === 'SKIP');
    p.status = arrived || (p.personScores || []).length ? 'Been' : (skipped ? 'Skipped' : 'Want');
  }
  if (notify) emit('places');
}

// ---------- live sync ----------
// Every RefreshSeconds while the app is open: one cheap poll. New check-ins are
// merged; if the trip's version changed (anyone saved anything), places reload.

let pollTimer = null;
let polling = false;

export function startPolling() {
  stopPolling();
  pollTick();
}

export function stopPolling() {
  clearTimeout(pollTimer);
  pollTimer = null;
}

async function pollTick() {
  if (polling) return;
  if (!state.trip || !state.me || document.visibilityState !== 'visible') { scheduleNext(); return; }
  polling = true;
  const tripId = state.trip.tripId;
  try {
    // Only check-ins the server has confirmed count for "since" (waiting ones have phone times).
    const confirmed = state.checkIns.filter((c) => !c.pending);
    const latest = confirmed.length ? confirmed[confirmed.length - 1].timestamp : '';
    const res = await api('poll', { tripId, sinceIso: latest });
    if (state.trip?.tripId === tripId) {
      if (mergeCheckIns(res.checkIns)) { emit('checkins'); applyLocalStatus(); }
      // Back online with changes waiting: send them first, so the reload below includes them.
      if (outbox.size) await flushOutbox();
      if (state.version !== null && res.version !== state.version) {
        // Something changed. Check-ins reload in full, because one sent late from an offline
        // phone carries its earlier tap time. Routes are extra: if they fail, places still refresh.
        await Promise.all([
          reloadPlaces(),
          loadCheckIns().catch(() => {}),
          loadRoutes().catch((err) => console.warn('routes not refreshed:', err.message)),
        ]);
      }
      state.version = res.version;
      // An app owner changed Settings or the rating questions (e.g. turned pacing nudges on).
      if (res.settingsVersion !== undefined) {
        if (state.settingsVersion !== undefined && res.settingsVersion !== state.settingsVersion) {
          await Promise.all([loadSettings(), loadCriteria()]).catch(() => {});
        }
        state.settingsVersion = res.settingsVersion;
      }
      state.sync = { ok: true, lastAt: Date.now(), failures: 0 };
      saveSnapshot();
    }
  } catch (err) {
    state.sync = { ...state.sync, ok: false, failures: state.sync.failures + 1 };
    if (err.code === 'AUTH_REQUIRED') { polling = false; return; } // sign-in screen takes over
  } finally {
    polling = false;
  }
  emit('sync');
  scheduleNext();
}

function scheduleNext() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(pollTick, Math.max(10, setting('RefreshSeconds', CONFIG.REFRESH_SECONDS)) * 1000);
}

// ---------- location ----------

let watchId = null;

/** Keep the "you are here" dot live while the app is open and visible. */
export function startLocationWatch() {
  if (watchId !== null || !('geolocation' in navigator)) return;
  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      state.myPos = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) };
      state.locationError = null;
      emit('position');
    },
    (err) => {
      state.locationError = err.code === 1
        ? 'Location is off for this site. Allow it in your browser settings to see distances.'
        : 'Could not find your location right now.';
      emit('position');
      if (err.code === 1) stopLocationWatch();
    },
    { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 },
  );
}

export function stopLocationWatch() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
}

// ---------- routes (Phase 5) ----------
// Edits show at once. Saves for one route run one at a time; each save is
// checked against the route version the server last confirmed. If your mate
// changed the route meanwhile (STALE_ROUTE), the same edit is redone on top of
// their version and sent again, so both changes survive.

const DRINK_CATEGORIES = ['Pub', 'Whisky_Bar', 'Cocktails', 'Tasting'];
const FOOD_CATEGORIES = ['Restaurant', 'Grab_and_Go'];
const confirmedRoutes = new Map(); // routeId -> last copy the server confirmed
const routeQueues = new Map();     // routeId -> { chain: Promise, pending: number }

const cloneRoute = (r) => ({ ...r, stops: r.stops.map((x) => ({ ...x })) });

export async function loadRoutes() {
  if (!state.trip) return;
  const tripId = state.trip.tripId;
  const list = await api('getRoutes', { tripId });
  if (state.trip?.tripId !== tripId) return;
  list.forEach((r) => confirmedRoutes.set(r.routeId, cloneRoute(r)));
  // Keep the on-screen copy of a route that still has saves in flight, and replay
  // edits waiting in the outbox (made offline) on top of the server's copy.
  state.routes = list.map((r) => (routeQueues.get(r.routeId)?.pending ? routeById(r.routeId) || r : withQueuedEdits(r)));
  if (!state.routes.some((r) => r.routeId === state.activeRouteId)) state.activeRouteId = state.routes[0]?.routeId || null;
  emit('routes');
}

export function routeById(id) { return state.routes.find((r) => r.routeId === id) || null; }
export function activeRoute() { return routeById(state.activeRouteId); }

export function setActiveRoute(id) {
  state.activeRouteId = id;
  save(ROUTE_KEY, id);
  emit('routes');
}

export function setShowRoute(on) {
  state.showRoute = on;
  save(SHOW_ROUTE_KEY, on);
  emit('routes');
}

export async function createRoute(name) {
  const r = await api('createRoute', { tripId: state.trip.tripId, name });
  confirmedRoutes.set(r.routeId, cloneRoute(r));
  state.routes = [...state.routes, r].sort((a, b) => a.name.localeCompare(b.name));
  setActiveRoute(r.routeId);
  return r;
}

export async function deleteRoute(routeId) {
  await api('deleteRoute', { routeId });
  state.routes = state.routes.filter((r) => r.routeId !== routeId);
  confirmedRoutes.delete(routeId);
  if (state.activeRouteId === routeId) setActiveRoute(state.routes[0]?.routeId || null);
  else emit('routes');
}

/**
 * Change a route. op(stops) returns the new stops (always work by placeId, so the
 * edit still makes sense on top of someone else's version). Optional newName renames.
 * Returns a promise that settles when this edit is saved (or has failed and been undone).
 */
export function editRoute(routeId, op, newName) {
  const shown = routeById(routeId);
  if (!shown) return Promise.resolve();
  const next = cloneRoute(shown);
  next.stops = op(next.stops);
  if (newName) next.name = newName;
  state.routes = state.routes.map((r) => (r.routeId === routeId ? next : r));
  emit('routes');

  const q = routeQueues.get(routeId) || { chain: Promise.resolve(), pending: 0 };
  q.pending++;
  q.chain = q.chain.then(async () => {
    // Edits already waiting offline go first, so they stay in order.
    if (outbox.find((e) => e.kind === 'route' && e.payload.routeId === routeId)) { queueRouteEdit(routeId, op, newName); return; }
    try {
      await sendRouteEdit(routeId, op, newName);
    } catch (err) {
      if (isNetworkError(err)) queueRouteEdit(routeId, op, newName); // offline: keep it and send later
    }
  }).finally(() => {
    q.pending--;
    if (!q.pending) {
      const confirmed = confirmedRoutes.get(routeId);
      if (confirmed) { state.routes = state.routes.map((r) => (r.routeId === routeId ? withQueuedEdits(cloneRoute(confirmed)) : r)); emit('routes'); }
    }
  });
  routeQueues.set(routeId, q);
  return q.chain;
}

async function sendRouteEdit(routeId, op, newName) {
  let base = confirmedRoutes.get(routeId);
  if (!base) return;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const saved = await api('saveRouteStops', {
        routeId, stops: op(cloneRoute(base).stops), expectedUpdatedAt: base.updatedAt, ...(newName ? { name: newName } : {}),
      });
      confirmedRoutes.set(routeId, cloneRoute(saved));
      return;
    } catch (err) {
      if (err.code === 'STALE_ROUTE' && err.extra?.latest) {
        base = err.extra.latest; // your mate's version: redo this edit on top of it
        confirmedRoutes.set(routeId, cloneRoute(base));
        if (attempt === 0) toast(`${err.message} Your change was added to theirs.`, 'info', 5000);
        continue;
      }
      if (isNetworkError(err)) throw err; // the caller keeps it for later
      if (err.code === 'NOT_FOUND') { await loadRoutes().catch(() => {}); }
      toast(`Route not saved: ${err.message}`, 'error', 7000);
      return; // the queue's finally puts the last confirmed copy back on screen
    }
  }
  toast('Route not saved: it kept changing. Try again.', 'error', 7000);
}

/** Keep a route edit for later (offline). Needs the op's saveable description. */
function queueRouteEdit(routeId, op, newName) {
  if (!op.desc) { toast('Route change not saved (no signal). Try again when you are back online.', 'error', 6000); return; }
  outbox.add('route', { routeId, op: op.desc, newName: newName || '' }, { label: 'route change' });
}

/** A route with the edits still waiting in the outbox applied (what you expect to see). */
function withQueuedEdits(route) {
  let r = route;
  for (const e of outbox.items) {
    if (e.kind !== 'route' || e.payload.routeId !== route.routeId) continue;
    const op = opFromDesc(e.payload.op);
    if (!op) continue;
    r = { ...r, stops: op(r.stops.map((x) => ({ ...x }))), name: e.payload.newName || r.name };
  }
  return r;
}

function opFromDesc(desc) {
  const make = routeOps[desc?.type];
  return make ? make(...(desc.args || [])) : null;
}

// Small, reusable edits (all by placeId). Each carries a saveable description
// (op.desc) so it can wait in the outbox while offline and be replayed later.
const described = (type, args, fn) => Object.assign(fn, { desc: { type, args } });
const newStop = (placeId) => ({ placeId, visited: false, note: '', plannedArrival: '' });
export const routeOps = {
  add: (placeId) => described('add', [placeId], (stops) => (stops.some((s) => s.placeId === placeId) ? stops : [...stops, newStop(placeId)])),
  remove: (placeId) => described('remove', [placeId], (stops) => stops.filter((s) => s.placeId !== placeId)),
  move: (placeId, delta) => described('move', [placeId, delta], (stops) => {
    const i = stops.findIndex((s) => s.placeId === placeId);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= stops.length) return stops;
    const copy = [...stops];
    [copy[i], copy[j]] = [copy[j], copy[i]];
    return copy;
  }),
  setVisited: (placeId, visited) => described('setVisited', [placeId, visited], (stops) => stops.map((s) => (s.placeId === placeId ? { ...s, visited } : s))),
  /** Put a stop back at a position (Undo of a remove). */
  insertAt: (placeId, index) => described('insertAt', [placeId, index], (stops) => {
    if (stops.some((s) => s.placeId === placeId)) return stops;
    const copy = [...stops];
    copy.splice(Math.min(index, copy.length), 0, newStop(placeId));
    return copy;
  }),
  /** These stops in this order first, anything else after (the shorter-order suggestion). */
  reorder: (ids) => described('reorder', [ids], (stops) => [
    ...ids.map((id) => stops.find((s) => s.placeId === id)).filter(Boolean),
    ...stops.filter((s) => !ids.includes(s.placeId)),
  ]),
  rename: () => described('rename', [], (stops) => stops),
  /** Replace the stops with these, in this order (a planned route). Keeps ticks on stops that stay. */
  setStops: (ids) => described('setStops', [ids], (stops) => ids.map((id) => stops.find((s) => s.placeId === id) || newStop(id))),
  /** Add these to the end, skipping any already on the route. */
  addMany: (ids) => described('addMany', [ids], (stops) => [...stops, ...ids.filter((id) => !stops.some((s) => s.placeId === id)).map(newStop)]),
};

/** Estimated walking minutes between two places (straight line x detour), or null without coordinates. */
export function legMinutes(a, b) {
  if (!a || !b || !hasCoords(a) || !hasCoords(b)) return null;
  return walkMinutesEstimate(haversineMeters(a, b), {
    detourFactor: setting('DetourFactor', CONFIG.DETOUR_FACTOR),
    metersPerMinute: setting('WalkMetersPerMinute', CONFIG.WALK_METERS_PER_MINUTE),
  });
}

/**
 * Section 9 rhythm warning: 3 or more drink stops in a row with no food between.
 * Food stops break a run; sights and landmarks neither count nor break it.
 * Returns [{ from, to, count }] with 1-based stop numbers.
 */
export function rhythmWarnings(stops) {
  const out = [];
  let run = [];
  const flush = () => { if (run.length >= 3) out.push({ from: run[0], to: run[run.length - 1], count: run.length }); run = []; };
  stops.forEach((s, i) => {
    const cat = placeById(s.placeId)?.category;
    if (DRINK_CATEGORIES.includes(cat)) run.push(i + 1);
    else if (FOOD_CATEGORIES.includes(cat)) flush();
  });
  flush();
  return out;
}

/** Index of the first stop not yet visited, or -1. */
export function nextStopIndex(route) {
  return route ? route.stops.findIndex((s) => !s.visited) : -1;
}

// ---------- colour palette (per phone) ----------
// 'cb' swaps red/amber/green for an orange-to-purple scale that people with
// red-green colour blindness can tell apart; every step also differs in lightness.
// Numbers are always on the pins, so colour is never the only signal.

export function applyPalette() {
  document.documentElement.classList.toggle('palette-cb', state.palette === 'cb');
}

export function setPalette(p) {
  state.palette = p === 'cb' ? 'cb' : 'standard';
  save(PALETTE_KEY, state.palette);
  applyPalette();
  emit('settings'); // anything drawing colours redraws
}

// ---------- match day (section 8) ----------

export const NEAR_GROUND_MINUTES = 15;
export const HARD_TO_GET_INTO = ['queue_risk', 'ticket_only'];

export function venuePoint() {
  const t = state.trip;
  return t && t.venueLat !== null && t.venueLat !== undefined ? { lat: t.venueLat, lng: t.venueLng, name: t.venueName || 'the ground' } : null;
}

/**
 * Is match-day mode on? From MatchDayWindowHoursBefore before kickoff to
 * MatchDayWindowHoursAfter after it, or whenever "preview" is switched on.
 * Returns { active, preview, kickoff (Date|null), msToKickoff }.
 */
export function matchDay() {
  const k = state.trip?.kickoffIso ? new Date(state.trip.kickoffIso) : null;
  const ms = k ? k.getTime() - Date.now() : null;
  const before = setting('MatchDayWindowHoursBefore', 6) * 3600e3;
  const after = setting('MatchDayWindowHoursAfter', 4) * 3600e3;
  const inWindow = ms !== null && ms <= before && ms >= -after;
  return { active: inWindow || state.matchPreview, preview: state.matchPreview && !inWindow, kickoff: k, msToKickoff: ms };
}

export function setMatchPreview(on) {
  state.matchPreview = on;
  emit('filters');
}

export function setMatchFilter(key, on) {
  state.matchFilters = { ...state.matchFilters, [key]: on };
  emit('filters');
}

/** "2 h 05 min", "3 days 4 h", "45 min". */
export function formatDuration(ms) {
  const min = Math.round(Math.abs(ms) / 60000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h ${String(min % 60).padStart(2, '0')} min`;
  return `${Math.floor(h / 24)} days ${h % 24} h`;
}

/** Replace the trip in state after an edit (keeps members if the reply has none). */
export function setTrip(trip) {
  state.trip = { ...state.trip, ...trip };
  state.trips = state.trips.map((t) => (t.tripId === trip.tripId ? { ...t, ...trip } : t));
  emit('tripinfo'); // details changed; not 'trip', which means a different trip was picked
}

applyPalette();

// ---------- list order (shared by the List, the map's card Next/Prev and imports) ----------

const STATUS_ORDER = { Want: 0, Been: 1, Skipped: 2 };
export const SORTS = {
  score: (a, b) => (displayedScore(b) ?? -1) - (displayedScore(a) ?? -1) || a.name.localeCompare(b.name),
  distance: (a, b) => (distanceMeters(a) ?? Infinity) - (distanceMeters(b) ?? Infinity) || a.name.localeCompare(b.name),
  status: (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name),
  name: (a, b) => a.name.localeCompare(b.name),
};

/** The sort the List is using right now (Nearby always means nearest first, section 7). */
export function effectiveSort() {
  return state.nearbyMinutes ? 'distance' : state.sort;
}

/**
 * The filtered places in the List's order: places by the current sort, then
 * landmarks by name. Next / Prev on a place card walks through this order.
 */
export function orderedPlaces() {
  const places = filteredPlaces();
  return [
    ...places.filter((p) => p.category !== 'Anchor').sort(SORTS[effectiveSort()] || SORTS.score),
    ...places.filter((p) => p.category === 'Anchor').sort(SORTS.name),
  ];
}

// ---------- ratings (offline mode) ----------

/** Same rule as personScore_ on the server: weighted mean of answered questions -> 0-100, or null. */
function scoreFor(answers, criteria) {
  let sum = 0, weights = 0;
  for (const c of criteria) {
    const v = answers[c.key];
    if (v === null || v === undefined || !(c.weight > 0)) continue;
    sum += v * c.weight; weights += c.weight;
  }
  return weights ? Math.round(((sum / weights - 1) / 3) * 100) : null;
}

/** Show a rating that is still waiting to be sent, as if the server had it. */
function applyLocalRating(payload) {
  const p = placeById(payload.placeId);
  if (!p) return null;
  const score = scoreFor(payload.scores || {}, state.criteria[p.category] || []);
  const mine = { email: me(), displayName: (state.trip?.members || []).find((m) => m.email.toLowerCase() === me())?.displayName || 'You',
    score, wouldReturn: payload.wouldReturn || '', pintPrice: payload.pintPrice ?? null, notes: payload.notes || '', visitTimestamp: payload.visitTimestamp, pending: true };
  p.personScores = [...(p.personScores || []).filter((x) => x.email.toLowerCase() !== me()), mine];
  const scores = p.personScores.map((x) => x.score).filter((x) => x !== null);
  p.blendedScore = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
  p.split = scores.length >= 2 && Math.max(...scores) - Math.min(...scores) >= setting('SplitThreshold', 30);
  p.status = 'Been';
  return score;
}

/**
 * Save my rating. Online: straight to the server (its score is shown). No signal:
 * kept in the outbox (same ratingId, so a resend is stored once) and shown at once.
 * Resolves { personScore, queued }.
 */
export async function submitRating(payload) {
  const full = { ...payload, ratingId: uuid(), visitTimestamp: payload.visitTimestamp || new Date().toISOString() };
  try {
    const saved = await api('saveRating', full);
    await reloadPlaces();
    return { personScore: saved.personScore, queued: false };
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    outbox.add('rating', full, { label: 'rating' });
    const score = applyLocalRating(full);
    emit('places');
    return { personScore: score, queued: true };
  }
}

// ---------- the outbox (offline mode) ----------

export const outbox = createOutbox({
  send: (e) => {
    if (e.kind === 'checkin') return api('addCheckIn', e.payload);
    if (e.kind === 'desire') return api('setDesireToTry', e.payload);
    if (e.kind === 'rating') return api('saveRating', e.payload);
    if (e.kind === 'route') {
      const op = opFromDesc(e.payload.op);
      return op ? sendRouteEdit(e.payload.routeId, op, e.payload.newName || undefined) : Promise.resolve();
    }
    return Promise.resolve();
  },
  onSent: (e, result) => {
    if (e.kind === 'route') {
      const confirmed = confirmedRoutes.get(e.payload.routeId);
      if (confirmed && !routeQueues.get(e.payload.routeId)?.pending) {
        state.routes = state.routes.map((r) => (r.routeId === e.payload.routeId ? withQueuedEdits(cloneRoute(confirmed)) : r));
        emit('routes');
      }
    }
    if (e.kind === 'checkin' && result) {
      state.checkIns = state.checkIns.map((c) => (c.checkInId === result.checkInId ? { ...result } : c));
      emit('checkins');
    }
    if (e.kind === 'desire' && result && !outbox.find((x) => x.kind === 'desire' && x.payload.placeId === e.payload.placeId)) {
      const p = placeById(e.payload.placeId);
      if (p) { p.desireToTry = result.desireToTry; emit('places'); } // includes the mate's latest
    }
  },
  onDropped: (e, err) => {
    toast(`Could not save ${e.label || 'a change'}: ${err.message}`, 'error', 7000);
    if (e.kind === 'checkin') { state.checkIns = state.checkIns.filter((c) => c.checkInId !== e.payload.checkInId); emit('checkins'); applyLocalStatus(); }
    if (e.kind !== 'checkin') reloadPlaces().catch(() => {});
  },
  onChange: () => emit('outbox'),
});

let lastReported = 0;
/** Send what is waiting; tell the user once something queued offline has gone. */
export async function flushOutbox() {
  const waiting = outbox.size;
  if (!waiting) return;
  const { sent, left } = await outbox.flush();
  if (sent && !left && Date.now() - lastReported > 3000 && waiting > 0 && state.sync.failures > 0) {
    lastReported = Date.now();
    toast(`✓ Back online: sent ${sent} saved change${sent === 1 ? '' : 's'}`, 'ok');
  }
  if (sent) saveSnapshot();
}

window.addEventListener('online', () => { flushOutbox().catch(() => {}); });

// ---------- saved copy of the trip (offline mode) ----------
// Everything needed to open the app with no signal, saved on the phone after each
// load or change. The app opens from it at once and then refreshes in the background.

const SNAP_KEY = 'rt.snapshot';
let snapTimer = null;

export function saveSnapshot() {
  clearTimeout(snapTimer);
  snapTimer = setTimeout(() => {
    if (!state.me || !state.trip) return;
    const snap = {
      savedAt: new Date().toISOString(), me: state.me, settings: state.settings, criteria: state.criteria,
      trips: state.trips, trip: state.trip, places: state.places, checkIns: state.checkIns,
      // The server-confirmed copy of each route, NOT the one on screen: edits waiting in the
      // outbox are replayed on top when the app reopens, so saving them here would apply them twice.
      routes: state.routes.map((r) => confirmedRoutes.get(r.routeId) || r),
    };
    try { localStorage.setItem(SNAP_KEY, JSON.stringify(snap)); } catch { /* storage full: next save may fit */ }
  }, 800);
}

/** Load the saved copy into state if it belongs to this signed-in account. Returns its time, or null. */
export function loadSnapshot(email) {
  let snap = null;
  try { snap = JSON.parse(localStorage.getItem(SNAP_KEY) || 'null'); } catch { snap = null; }
  if (!snap || !snap.me || !snap.trip || (email && snap.me.email.toLowerCase() !== email.toLowerCase())) return null;
  Object.assign(state, {
    me: snap.me, settings: snap.settings, criteria: snap.criteria || {}, trips: snap.trips || [], trip: snap.trip,
    places: snap.places || [], checkIns: snap.checkIns || [], routes: snap.routes || [],
  });
  state.routes.forEach((r) => confirmedRoutes.set(r.routeId, cloneRoute(r)));
  state.routes = state.routes.map(withQueuedEdits);
  reapplyPending();
  applyLocalStatus(false);
  if (!state.routes.some((r) => r.routeId === state.activeRouteId)) state.activeRouteId = state.routes[0]?.routeId || null;
  // Not a real server version: the first successful refresh will see a change and reload everything.
  state.version = 'saved-copy';
  return snap.savedAt;
}

export function clearSnapshot() {
  try { localStorage.removeItem(SNAP_KEY); } catch { /* ignore */ }
}

['places', 'checkins', 'routes', 'trip', 'tripinfo', 'settings', 'criteria'].forEach((e) => on(e, () => { if (state.me) saveSnapshot(); }));

/**
 * After opening from the saved copy: fetch everything fresh without resetting the
 * screen. Throws if the server cannot be reached (the app stays on the saved copy).
 */
export async function refreshFromServer() {
  state.me = { ...state.me, ...(await api('whoAmI')) };
  await Promise.all([loadSettings(), loadCriteria(), loadTrips()]);
  const still = state.trip && state.trips.some((t) => t.tripId === state.trip.tripId);
  if (!still) { await selectTrip(); return; }
  setTrip(await api('getTrip', { tripId: state.trip.tripId }));
  await flushOutbox().catch(() => {});
  await Promise.all([reloadPlaces(), loadCheckIns(), loadRoutes().catch(() => {})]);
  state.version = null; // fresh now: the next refresh just notes the server's version
  state.sync = { ok: true, lastAt: Date.now(), failures: 0 };
  emit('sync');
}
