// map.js: ALL Leaflet code lives here, so the map library can be swapped later.
// Leaflet itself is loaded from the CDN in index.html as the global `L`.
//
// Pins always show their number (never colour alone). Anchors are a square with a flag.

import { CONFIG } from './config.js';

/** Which colour band a blended score falls in. null/undefined = unrated. */
export function scoreBand(score, t = CONFIG.SCORE_THRESHOLDS) {
  if (score === null || score === undefined || Number.isNaN(score)) return 'unrated';
  if (score < t.red) return 'red';
  if (score < t.amber) return 'amber';
  if (score < t.lightGreen) return 'lightgreen';
  return 'darkgreen';
}

function pinIcon({ band, label, kind }) {
  const span = document.createElement('span');
  span.textContent = label; // textContent, then outerHTML: the label is escaped, never raw HTML
  const inner = document.createElement('div');
  inner.className = kind === 'anchor' ? 'pin pin--anchor' : `pin pin--${band}`;
  inner.appendChild(span);
  return L.divIcon({
    className: 'pin-hit', // 48px transparent tap target
    html: inner.outerHTML,
    iconSize: [48, 48],
    iconAnchor: [24, 44],
  });
}

/**
 * Create the map in `el`.
 * Returns a small controller so the rest of the app never calls Leaflet directly.
 */
export function createMap(el, { center = CONFIG.MAP_CENTER, zoom = CONFIG.MAP_ZOOM, onPinTap, onMapTap, onFirstTiles } = {}) {
  const map = L.map(el, { zoomControl: true, tap: true }).setView(center, zoom);

  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  // 'tileload' fires when the first real tile image arrives ('load' can fire before any tile is requested).
  if (onFirstTiles) tiles.once('tileload', onFirstTiles);

  const pinLayer = L.layerGroup().addTo(map);
  const extraLayers = {};
  let youAreHere = null;
  let youAccuracy = null;

  if (onMapTap) map.on('click', (e) => onMapTap({ lat: e.latlng.lat, lng: e.latlng.lng }));

  /** pins: [{ id, lat, lng, score, label?, kind?: 'place'|'anchor', title }] */
  function setPins(pins) {
    pinLayer.clearLayers();
    for (const p of pins) {
      const kind = p.kind || 'place';
      const band = scoreBand(p.score);
      const label = kind === 'anchor' ? '⚑' : (p.label ?? (p.score === null || p.score === undefined ? '–' : String(Math.round(p.score))));
      const m = L.marker([p.lat, p.lng], { icon: pinIcon({ band, label, kind }), title: p.title || '', keyboard: true });
      if (onPinTap) m.on('click', () => onPinTap(p));
      m.addTo(pinLayer);
    }
  }

  /** A separate named layer of plain pins (the spike uses it for geocode results). */
  function setExtraPins(name, pins, cssKind = 'extra') {
    if (extraLayers[name]) extraLayers[name].clearLayers();
    else extraLayers[name] = L.layerGroup().addTo(map);
    for (const p of pins) {
      const m = L.marker([p.lat, p.lng], { icon: pinIcon({ band: cssKind, label: p.label || '', kind: 'place' }), title: p.title || '' });
      m.addTo(extraLayers[name]);
    }
  }

  function setYouAreHere(pos) {
    const latlng = [pos.lat, pos.lng];
    if (!youAreHere) {
      youAccuracy = L.circle(latlng, { radius: pos.accuracy || 0, className: 'you-accuracy', interactive: false }).addTo(map);
      youAreHere = L.circleMarker(latlng, { radius: 9, className: 'you-dot', interactive: false }).addTo(map);
    } else {
      youAreHere.setLatLng(latlng);
      youAccuracy.setLatLng(latlng).setRadius(pos.accuracy || 0);
    }
  }

  /** Zoom to show every pin (and the user, if known). */
  function fitAll(padding = 40) {
    const bounds = L.latLngBounds([]);
    pinLayer.eachLayer((m) => bounds.extend(m.getLatLng()));
    Object.values(extraLayers).forEach((g) => g.eachLayer((m) => bounds.extend(m.getLatLng())));
    if (youAreHere) bounds.extend(youAreHere.getLatLng());
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [padding, padding], maxZoom: 17 });
  }

  function panTo(point, zoomLevel) {
    map.setView([point.lat, point.lng], zoomLevel ?? map.getZoom());
  }

  /** Leaflet needs this after its container changes size (e.g. a panel opens). */
  function refreshSize() { map.invalidateSize(); }

  return { setPins, setExtraPins, setYouAreHere, fitAll, panTo, refreshSize, countPins: () => pinLayer.getLayers().length };
}
