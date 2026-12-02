// store.js: the app's shared state and data loading. Screens read from `state`
// and re-render when told to via on(event, fn). Only this file and the forms
// call the API for trip/place data.

import { api } from './api.js';
import { CONFIG } from './config.js';
import { haversineMeters, walkMinutesEstimate, formatWalk } from './geo.js';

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
};

// ---------- tiny event bus ----------
const listeners = {};
export function on(event, fn) { (listeners[event] ||= []).push(fn); }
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

const me = () => (state.me?.email || '').toLowerCase();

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
  emit('trip');
  await reloadPlaces();
  return state.trip;
}

export function cityName() {
  return state.trip ? state.trip.city : '';
}

// ---------- places ----------

export async function reloadPlaces() {
  if (!state.trip) return;
  state.places = await api('getPlaces', { tripId: state.trip.tripId });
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

/** Places that pass the filters. Anchors always pass (they are landmarks, not choices). */
export function filteredPlaces() {
  const cats = state.filters.categories;
  return state.places.filter((p) => p.category === 'Anchor' || cats.size === 0 || cats.has(p.category));
}

// ---------- distance ----------

export function distanceMeters(p) {
  if (!state.myPos || !hasCoords(p)) return null;
  return haversineMeters(state.myPos, p);
}

/** "~8 min" from the phone's location, or '' when unknown. Always an estimate. */
export function walkLabel(p) {
  const d = distanceMeters(p);
  if (d === null) return '';
  return formatWalk(walkMinutesEstimate(d, {
    detourFactor: setting('DetourFactor', CONFIG.DETOUR_FACTOR),
    metersPerMinute: setting('WalkMetersPerMinute', CONFIG.WALK_METERS_PER_MINUTE),
  }));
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
