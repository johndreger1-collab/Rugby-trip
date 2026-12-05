// store.js: the app's shared state and data loading. Screens read from `state`
// and re-render when told to via on(event, fn). Only this file and the forms
// call the API for trip/place data.

import { api } from './api.js';
import { CONFIG } from './config.js';
import { haversineMeters, walkMinutesEstimate, formatWalk } from './geo.js';
import { toast } from './ui.js';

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

// ---------- desire to try: instant on screen, saved in the background ----------
// Each tap updates the screen at once. Only one save per place is in flight;
// taps made meanwhile collapse into one follow-up save of the LAST value.

const desireSaves = new Map(); // placeId -> { pending, inFlight, latest }

export function setDesire(placeId, value) {
  const p = placeById(placeId);
  if (!p) return;
  applyMyDesire(p, value);
  emit('places');
  const job = desireSaves.get(placeId) || { pending: undefined, inFlight: false, latest: value };
  job.pending = value;
  job.latest = value;
  desireSaves.set(placeId, job);
  if (!job.inFlight) flushDesire(placeId, job);
}

function applyMyDesire(p, value) {
  const map = { ...(p.desireToTry || {}) };
  if (value === null) delete map[me()]; else map[me()] = value;
  p.desireToTry = map;
}

async function flushDesire(placeId, job) {
  job.inFlight = true;
  while (job.pending !== undefined) {
    const value = job.pending;
    job.pending = undefined;
    try {
      const res = await api('setDesireToTry', { placeId, value });
      const p = placeById(placeId);
      if (p && job.pending === undefined) { p.desireToTry = res.desireToTry; emit('places'); } // includes the mate's latest
    } catch (err) {
      if (job.pending === undefined) {
        toast(`"Want to try" not saved: ${err.message}`, 'error', 6000);
        reloadPlaces().catch(() => {}); // show what the server really has
      }
    }
  }
  job.inFlight = false;
  desireSaves.delete(placeId);
}

/** After a reload, keep taps that are still being saved, so the screen does not flick back. */
function reapplyPendingDesires() {
  desireSaves.forEach((job, placeId) => { const p = placeById(placeId); if (p) applyMyDesire(p, job.latest); });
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
  reapplyPendingDesires();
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
  state.checkIns = list;
  emit('checkins');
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
  const pos = state.myPos;
  const saved = await api('addCheckIn', {
    tripId: state.trip.tripId, type, placeId, value,
    lat: pos ? pos.lat : null, lng: pos ? pos.lng : null,
  });
  mergeCheckIns([saved]);
  emit('checkins');
  if (['ARRIVE', 'SKIP', 'UNDO', 'LEAVE'].includes(type)) applyLocalStatus();
  return saved;
}

/** Re-derive Want / Been / Skipped from check-ins + ratings (same rule as the server, section 5.2). */
function applyLocalStatus() {
  const active = activeCheckIns();
  for (const p of state.places) {
    const arrived = active.some((c) => c.placeId === p.placeId && c.type === 'ARRIVE');
    const skipped = active.some((c) => c.placeId === p.placeId && c.type === 'SKIP');
    p.status = arrived || (p.personScores || []).length ? 'Been' : (skipped ? 'Skipped' : 'Want');
  }
  emit('places');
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
    const latest = state.checkIns.length ? state.checkIns[state.checkIns.length - 1].timestamp : '';
    const res = await api('poll', { tripId, sinceIso: latest });
    if (state.trip?.tripId === tripId) {
      if (mergeCheckIns(res.checkIns)) { emit('checkins'); applyLocalStatus(); }
      if (state.version !== null && res.version !== state.version) {
        // Routes are extra: if they fail (e.g. Apps Script not updated yet), places still refresh.
        await Promise.all([reloadPlaces(), loadRoutes().catch((err) => console.warn('routes not refreshed:', err.message))]);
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
  // Keep the on-screen copy of a route that still has saves in flight.
  state.routes = list.map((r) => (routeQueues.get(r.routeId)?.pending ? routeById(r.routeId) || r : r));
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
  q.chain = q.chain.then(() => sendRouteEdit(routeId, op, newName)).finally(() => {
    q.pending--;
    if (!q.pending) {
      const confirmed = confirmedRoutes.get(routeId);
      if (confirmed) { state.routes = state.routes.map((r) => (r.routeId === routeId ? cloneRoute(confirmed) : r)); emit('routes'); }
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
      if (err.code === 'NOT_FOUND') { await loadRoutes().catch(() => {}); }
      toast(`Route not saved: ${err.message}`, 'error', 7000);
      return; // the queue's finally puts the last confirmed copy back on screen
    }
  }
  toast('Route not saved: it kept changing. Try again.', 'error', 7000);
}

// Small, reusable edits (all by placeId).
export const routeOps = {
  add: (placeId) => (stops) => (stops.some((s) => s.placeId === placeId) ? stops : [...stops, { placeId, visited: false, note: '', plannedArrival: '' }]),
  remove: (placeId) => (stops) => stops.filter((s) => s.placeId !== placeId),
  move: (placeId, delta) => (stops) => {
    const i = stops.findIndex((s) => s.placeId === placeId);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= stops.length) return stops;
    const copy = [...stops];
    [copy[i], copy[j]] = [copy[j], copy[i]];
    return copy;
  },
  setVisited: (placeId, visited) => (stops) => stops.map((s) => (s.placeId === placeId ? { ...s, visited } : s)),
  rename: () => (stops) => stops,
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
