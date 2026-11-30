// map-screen.js: the home screen. Full-screen map, filter chips, score pins,
// a "you are here" dot, and the + Add place / locate buttons.

import { el, toast } from './ui.js';
import { state, on, filteredPlaces, thresholds, hasCoords, startLocationWatch } from './store.js';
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
  const addBtn = el('button', { class: 'fab', onclick: () => openAddPlace({ mainMap: map }) }, '＋ Add place');
  const empty = el('div', { class: 'map-empty', hidden: true });

  root.append(el('div', { class: 'map-filters' }, filterBar()), mapEl, banner, empty, el('div', { class: 'fabs' }, locateBtn, addBtn));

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
      onChanged: (saved) => { if (hasCoords(saved)) map.panTo(saved); },
      onClose: () => { if (selectedId === placeId) { selectedId = null; render(); } },
    });
  }

  function render() {
    map.setThresholds(thresholds());
    const places = filteredPlaces();
    map.setPins(places.map((p) => ({
      id: p.placeId, lat: p.lat, lng: p.lng, score: p.blendedScore, title: p.name,
      kind: p.category === 'Anchor' ? 'anchor' : 'place',
      // Unrated pins show the group's average "desire to try" when set (Phase 3 adds the input).
      label: p.blendedScore === null ? desireLabel(p) : undefined,
      faded: p.status === 'Skipped',
      unconfirmed: !p.coordConfirmed,
      selected: p.placeId === selectedId,
    })));
    const mapped = state.places.filter(hasCoords).length;
    empty.hidden = !!mapped || !state.trip;
    empty.replaceChildren(el('p', {}, state.places.length
      ? 'None of this trip\'s places have a location yet. Open the List and use "Set pin".'
      : 'No places yet. Tap "＋ Add place" to add the first one.'));
    if (!fitted && map.countPins()) { map.fitAll(); fitted = true; }
  }

  function locate() {
    startLocationWatch();
    if (state.myPos) map.panTo(state.myPos, 16);
    else toast(state.locationError || 'Finding your location…', state.locationError ? 'error' : 'info');
  }

  on('places', render);
  on('filters', render);
  on('settings', render);
  on('trip', () => { fitted = false; selectedId = null; });
  on('position', () => { if (state.myPos) map.setYouAreHere(state.myPos); });

  render();
  return { map, refreshSize: () => map.refreshSize(), showCard };
}

function desireLabel(p) {
  const vals = Object.values(p.desireToTry || {}).map(Number).filter((n) => n >= 1 && n <= 4);
  if (!vals.length) return '–';
  return (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1).replace(/\.0$/, '');
}
