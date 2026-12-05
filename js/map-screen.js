// map-screen.js: the home screen. Full-screen map, filter chips, score pins,
// a "you are here" dot, and the + Add place / locate buttons.

import { el, toast } from './ui.js';
import { state, on, filteredPlaces, thresholds, hasCoords, startLocationWatch, displayedScore, desireAverage, nearbyRadiusMeters, activeRoute, nextStopIndex, placeById, orderedPlaces } from './store.js';
import { openCheckIn } from './checkin.js';
import { matchBanner } from './matchday.js';
import { openColourKey } from './colour-key.js';
import { pacingBanner } from './pacing.js';
import { openGetMeHome } from './home.js';
import { createMap } from './map.js';
import { openPlaceCard } from './place-card.js';
import { openAddPlace, cancelDropPin } from './place-form.js';
import { filterBar } from './filters.js';
import { CONFIG } from './config.js';

export function initMapScreen(root) {
  const mapEl = el('div', { class: 'main-map', id: 'map', role: 'region', 'aria-label': 'Map of places' });
  const banner = el('div', { class: 'pick-banner', role: 'status' },
    el('span', {}, 'Tap the map where the place is'),
    el('button', { class: 'btn btn--small', onclick: () => cancelDropPin(map) }, 'Cancel'));
  const locateBtn = el('button', { class: 'fab fab--round', 'aria-label': 'Centre on my location', title: 'Centre on me', onclick: locate }, '◎');
  const addBtn = el('button', { class: 'fab fab--quiet', onclick: () => openAddPlace({ mainMap: map }) }, '＋ Add place');
  const checkInBtn = el('button', { class: 'fab', onclick: () => openCheckIn() }, '✓ Check in');
  const empty = el('div', { class: 'map-empty', hidden: true });

  const keyBtn = el('button', { class: 'map-key-btn', onclick: openColourKey, 'aria-label': 'Colour key' }, '🎨 Key');
  const pacing = pacingBanner({ onOpen: (p) => showCard(p.placeId), onHome: () => openGetMeHome() });
  root.append(el('div', { class: 'map-filters' }, filterBar(), matchBanner(), pacing), mapEl, banner, empty, keyBtn, el('div', { class: 'fabs' }, locateBtn, addBtn, checkInBtn));

  let selectedId = null;
  let fitted = false;

  const map = createMap(mapEl, {
    thresholds: thresholds(),
    center: state.trip?.venueLat != null ? [state.trip.venueLat, state.trip.venueLng] : CONFIG.MAP_CENTER,
    onPinTap: (p) => showCard(p.id),
  });

  function showCard(placeId) {
    const place = state.places.find((x) => x.placeId === placeId);
    if (!place) return;
    selectedId = placeId;
    render();
    openPlaceCard(place, {
      fallbackCenter: map.center(),
      sequence: orderedPlaces().map((p) => p.placeId), // Next / Prev walk the List's order
      onChanged: (saved) => { if (hasCoords(saved)) map.panTo(saved); },
      onNavigate: (p) => { selectedId = p.placeId; render(); if (hasCoords(p)) map.panTo(p); },
      onClose: () => { selectedId = null; render(); },
    });
  }

  function render() {
    map.setThresholds(thresholds());
    const places = filteredPlaces();
    map.setPins(places.map((p) => {
      const score = displayedScore(p);
      return {
      id: p.placeId, lat: p.lat, lng: p.lng, score, title: p.name,
      kind: p.category === 'Anchor' ? 'anchor' : 'place',
      // Unrated (grey) pins show the group's average "desire to try" (1-4) when set.
      label: score === null ? desireLabel(p) : undefined,
      faded: p.status === 'Skipped',
      unconfirmed: !p.coordConfirmed,
      selected: p.placeId === selectedId || p.placeId === nextStopId(),
      };
    }));
    const mapped = state.places.filter(hasCoords).length;
    const nearbyEmpty = state.nearbyMinutes && state.myPos && !places.some((p) => p.category !== 'Anchor' && hasCoords(p));
    empty.hidden = !(state.trip && (!mapped || nearbyEmpty || (state.nearbyMinutes && !state.myPos)));
    empty.replaceChildren(el('p', {}, !state.places.length
      ? 'No places yet. Tap "＋ Add place" to add the first one.'
      : !mapped ? 'None of this trip\'s places have a location yet. Open the List and use "Set pin".'
        : !state.myPos ? (state.locationError || 'Nearby needs your location. Finding you…')
          : `Nothing within ~${state.nearbyMinutes} min walk (estimate). Try a bigger radius.`));
    updateRadius();
    drawRoute();
    fitIfReady();
  }

  // Zoom to the pins once, but only when the map is on screen: fitting a hidden
  // (zero-size) map zooms right in, which happened after a reload on another tab.
  function fitIfReady() {
    if (!fitted && map.countPins() && mapEl.clientWidth > 0 && mapEl.clientHeight > 0) { map.fitAll(); fitted = true; }
  }

  /** The next unvisited stop of the route being shown (highlighted like a selected pin). */
  function nextStopId() {
    const r = state.showRoute ? activeRoute() : null;
    const i = nextStopIndex(r);
    return i >= 0 ? r.stops[i].placeId : null;
  }

  function drawRoute() {
    const r = state.showRoute ? activeRoute() : null;
    if (!r) { map.setRoute(null); return; }
    const next = nextStopIndex(r);
    map.setRoute(r.stops.map((s, i) => ({ s, i, p: placeById(s.placeId) }))
      .filter(({ p }) => p && hasCoords(p))
      .map(({ s, i, p }) => ({ lat: p.lat, lng: p.lng, number: i + 1, visited: s.visited, next: i === next, title: `Stop ${i + 1}: ${p.name}` })));
  }

  function updateRadius() {
    map.setRadius(state.nearbyMinutes ? state.myPos : null, state.nearbyMinutes ? nearbyRadiusMeters(state.nearbyMinutes) : 0);
  }

  function locate() {
    startLocationWatch();
    if (state.myPos) map.panTo(state.myPos, 16);
    else toast(state.locationError || 'Finding your location…', state.locationError ? 'error' : 'info');
  }

  on('places', render);
  let lastNearby = state.nearbyMinutes;
  on('filters', () => {
    render();
    if (state.nearbyMinutes && state.nearbyMinutes !== lastNearby) map.fitRadius(); // zoom to the circle when Nearby turns on/changes
    lastNearby = state.nearbyMinutes;
  });
  on('settings', render);
  on('routes', render);
  on('tripinfo', render);
  on('trip', () => { fitted = false; selectedId = null; });
  let firstFix = true;
  on('position', () => {
    if (!state.myPos) return;
    map.setYouAreHere(state.myPos);
    if (state.nearbyMinutes) {
      render(); // the set of nearby places moves with you
      if (firstFix) map.fitRadius();
    }
    firstFix = false;
  });

  render();
  /** Called from the Route tab's "View on map": zoom to the route's stops. */
  function fitRoute() {
    const r = activeRoute();
    if (!r) return;
    const pts = r.stops.map((s) => placeById(s.placeId)).filter((p) => p && hasCoords(p));
    if (pts.length) map.fitPoints(pts);
  }

  return { map, refreshSize: () => { map.refreshSize(); fitIfReady(); }, showCard, fitRoute };
}

function desireLabel(p) {
  const avg = desireAverage(p);
  return avg === null ? '–' : avg.toFixed(1).replace(/\.0$/, '');
}
