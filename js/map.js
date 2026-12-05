// map.js: ALL Leaflet code lives here, so the map library can be swapped later.
// Leaflet itself is loaded from the CDN in index.html as the global `L`.
//
// Pins always show their number (never colour alone). Anchors are a square with a flag.
// Skipped places are faded; places whose location is not confirmed get a dashed outline.

import { CONFIG } from './config.js';

/** Which colour band a blended score falls in. null/undefined = unrated. */
export function scoreBand(score, t = CONFIG.SCORE_THRESHOLDS) {
  if (score === null || score === undefined || Number.isNaN(score)) return 'unrated';
  if (score < t.red) return 'red';
  if (score < t.amber) return 'amber';
  if (score < t.lightGreen) return 'lightgreen';
  return 'darkgreen';
}

const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** Build a pin icon. The label goes in via textContent, then outerHTML, so it is always escaped. */
function pinIcon({ band, label, kind, extraClass = '' }) {
  const span = document.createElement('span');
  span.textContent = label;
  const inner = document.createElement('div');
  inner.className = `${kind === 'anchor' ? 'pin pin--anchor' : `pin pin--${band}`} ${extraClass}`.trim();
  inner.appendChild(span);
  return L.divIcon({ className: 'pin-hit', html: inner.outerHTML, iconSize: [48, 48], iconAnchor: [24, 44] });
}

function addTiles(map, onFirstTiles) {
  // crossOrigin: tiles are fetched with CORS (OSM allows it), so the offline cache stores
  // them at their real size instead of as padded "opaque" responses that fill the phone's quota.
  const tiles = L.tileLayer(OSM_TILES, { maxZoom: 19, attribution: OSM_ATTRIBUTION, crossOrigin: true }).addTo(map);
  // 'tileload' fires when the first real tile image arrives ('load' can fire before any tile is requested).
  if (onFirstTiles) tiles.once('tileload', onFirstTiles);
  return tiles;
}

/**
 * Create the main map in `el`.
 * Returns a small controller so the rest of the app never calls Leaflet directly.
 */
export function createMap(el, { center = CONFIG.MAP_CENTER, zoom = CONFIG.MAP_ZOOM, onPinTap, onMapTap, onFirstTiles, thresholds } = {}) {
  const map = L.map(el, { zoomControl: false }).setView(center, zoom);
  L.control.zoom({ position: 'bottomleft' }).addTo(map); // top is taken by the filter chips
  addTiles(map, onFirstTiles);

  const pinLayer = L.layerGroup().addTo(map);
  const extraLayers = {};
  let youAreHere = null;
  let youAccuracy = null;
  let tapMode = null; // when set, the next map tap goes here instead of onMapTap
  let bandThresholds = thresholds || CONFIG.SCORE_THRESHOLDS;

  map.on('click', (e) => {
    const point = { lat: e.latlng.lat, lng: e.latlng.lng };
    if (tapMode) { const fn = tapMode; tapMode = null; el.classList.remove('map--picking'); fn(point); return; }
    if (onMapTap) onMapTap(point);
  });

  /**
   * pins: [{ id, lat, lng, score, label?, kind?: 'place'|'anchor', title, faded?, unconfirmed?, selected? }]
   * Pins without coordinates are skipped.
   */
  function setPins(pins) {
    pinLayer.clearLayers();
    for (const p of pins) {
      if (p.lat === null || p.lat === undefined) continue;
      const kind = p.kind || 'place';
      const band = scoreBand(p.score, bandThresholds);
      const label = kind === 'anchor' ? '⚑' : (p.label ?? (p.score === null || p.score === undefined ? '–' : String(Math.round(p.score))));
      const extraClass = [p.faded && 'pin--faded', p.unconfirmed && 'pin--unconfirmed', p.selected && 'pin--selected'].filter(Boolean).join(' ');
      const m = L.marker([p.lat, p.lng], {
        icon: pinIcon({ band, label, kind, extraClass }), title: p.title || '', alt: p.title || '', keyboard: true,
        zIndexOffset: p.selected ? 1000 : 0,
      });
      if (onPinTap) m.on('click', () => onPinTap(p));
      m.addTo(pinLayer);
    }
  }

  /** A separate named layer of plain pins (the spike uses it for geocode results). */
  function setExtraPins(name, pins, cssKind = 'extra') {
    if (extraLayers[name]) extraLayers[name].clearLayers();
    else extraLayers[name] = L.layerGroup().addTo(map);
    for (const p of pins) {
      L.marker([p.lat, p.lng], { icon: pinIcon({ band: cssKind, label: p.label || '', kind: 'place' }), title: p.title || '' })
        .addTo(extraLayers[name]);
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

  /** Zoom to show every pin (and the user, if known and close by). */
  function fitAll(padding = 40) {
    const bounds = L.latLngBounds([]);
    pinLayer.eachLayer((m) => bounds.extend(m.getLatLng()));
    Object.values(extraLayers).forEach((g) => g.eachLayer((m) => bounds.extend(m.getLatLng())));
    if (youAreHere && bounds.isValid() && bounds.pad(1).contains(youAreHere.getLatLng())) bounds.extend(youAreHere.getLatLng());
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [padding, padding], maxZoom: 17 });
  }

  // ---- route overlay: dashed straight lines in stop order, plus stop numbers ----
  const routeLayer = L.layerGroup().addTo(map);
  /**
   * stops: [{ lat, lng, number, visited, next, title }] in order (stops without coordinates left out).
   * Lines are straight between stops, so they are labelled approximate in the UI.
   */
  function setRoute(stops) {
    routeLayer.clearLayers();
    if (!stops || stops.length < 1) return;
    if (stops.length > 1) {
      L.polyline(stops.map((s) => [s.lat, s.lng]), { className: 'route-line', interactive: false }).addTo(routeLayer);
    }
    for (const s of stops) {
      const tag = document.createElement('div');
      tag.className = `stop-tag${s.visited ? ' stop-tag--visited' : ''}${s.next ? ' stop-tag--next' : ''}`;
      tag.textContent = s.visited ? '✓' : String(s.number);
      L.marker([s.lat, s.lng], {
        icon: L.divIcon({ className: 'stop-tag-hit', html: tag.outerHTML, iconSize: [26, 26], iconAnchor: [-6, 50] }),
        interactive: false, keyboard: false, zIndexOffset: 2000, title: s.title || '',
      }).addTo(routeLayer);
    }
  }

  let radiusCircle = null;
  /** Dashed circle for the Nearby radius (straight-line equivalent of the walk). null hides it. */
  function setRadius(center, meters) {
    if (!center || !meters) { radiusCircle?.remove(); radiusCircle = null; return; }
    if (!radiusCircle) radiusCircle = L.circle([center.lat, center.lng], { radius: meters, className: 'nearby-ring', interactive: false }).addTo(map);
    else radiusCircle.setLatLng([center.lat, center.lng]).setRadius(meters);
  }

  function fitRadius() {
    if (radiusCircle) map.fitBounds(radiusCircle.getBounds(), { padding: [24, 24] });
  }

  function fitPoints(points, padding = 48) {
    const b = L.latLngBounds(points.map((p) => [p.lat, p.lng]));
    if (b.isValid()) map.fitBounds(b, { padding: [padding, padding], maxZoom: 17 });
  }

  function panTo(point, zoomLevel) {
    map.setView([point.lat, point.lng], zoomLevel ?? map.getZoom());
  }

  /** The next tap on the map calls fn({ lat, lng }) instead of the normal handler. Pass null to cancel. */
  function pickPoint(fn) {
    tapMode = fn;
    el.classList.toggle('map--picking', !!fn);
  }

  function getCenter() {
    const c = map.getCenter();
    return { lat: c.lat, lng: c.lng };
  }

  return {
    setPins, setExtraPins, setYouAreHere, setRoute, fitPoints, setRadius, fitRadius, fitAll, panTo, pickPoint, center: getCenter,
    setThresholds: (t) => { bandThresholds = t; },
    refreshSize: () => map.invalidateSize(),
    countPins: () => pinLayer.getLayers().length,
  };
}

/**
 * A small map with one draggable pin, used to confirm or move a place's location.
 * Tapping the map also moves the pin there. onMove({ lat, lng }) fires after each move.
 */
export function createPickerMap(el, point, { onMove, zoom = 17 } = {}) {
  const map = L.map(el, { zoomControl: true, attributionControl: true }).setView([point.lat, point.lng], zoom);
  addTiles(map);
  const icon = L.divIcon({ className: 'pin-hit', html: '<div class="pin pin--picker"><span>●</span></div>', iconSize: [48, 48], iconAnchor: [24, 44] });
  const marker = L.marker([point.lat, point.lng], { icon, draggable: true, autoPan: true, title: 'Drag to the right spot' }).addTo(map);
  const report = () => { const ll = marker.getLatLng(); onMove?.({ lat: ll.lat, lng: ll.lng }); };
  marker.on('dragend', report);
  map.on('click', (e) => { marker.setLatLng(e.latlng); report(); });
  // The sheet animates open; Leaflet needs the final size to draw tiles.
  setTimeout(() => map.invalidateSize(), 250);
  return {
    getPoint: () => { const ll = marker.getLatLng(); return { lat: ll.lat, lng: ll.lng }; },
    setPoint: (p) => { marker.setLatLng([p.lat, p.lng]); map.setView([p.lat, p.lng]); },
    destroy: () => map.remove(),
  };
}
