// links.js: builds every Google Maps link (no API key needed) and opens them
// in a new tab so the app stays open underneath.

const DIR = 'https://www.google.com/maps/dir/?api=1';

const ll = (p) => `${p.lat},${p.lng}`;

/** Walking (or transit) directions to a point. Origin defaults to the phone's location. */
export function directionsUrl(dest, { origin = null, mode = 'walking' } = {}) {
  let url = `${DIR}&destination=${encodeURIComponent(typeof dest === 'string' ? dest : ll(dest))}&travelmode=${mode}`;
  if (origin) url += `&origin=${encodeURIComponent(ll(origin))}`;
  return url;
}

/**
 * Walking route through an ordered list of points. If there are more stops than
 * maxWaypoints allows, the route is split into legs; each leg starts where the
 * previous one ended. Returns an array of { url, from, to } (1-based stop numbers).
 */
export function routeUrls(points, { maxWaypoints = 9 } = {}) {
  if (points.length < 2) return [];
  const legs = [];
  const perLeg = maxWaypoints + 2; // origin + waypoints + destination
  for (let start = 0; start < points.length - 1; start += perLeg - 1) {
    const slice = points.slice(start, start + perLeg);
    const origin = slice[0];
    const dest = slice[slice.length - 1];
    const waypoints = slice.slice(1, -1);
    let url = `${DIR}&origin=${encodeURIComponent(ll(origin))}&destination=${encodeURIComponent(ll(dest))}&travelmode=walking`;
    if (waypoints.length) url += `&waypoints=${encodeURIComponent(waypoints.map(ll).join('|'))}`;
    legs.push({ url, from: start + 1, to: start + slice.length });
  }
  return legs;
}

/** Open a place in Google Maps (hours, photos, reviews). Prefers a stored link. */
export function placeUrl({ name, area = '', city = '', googleMapsUrl = '' }) {
  if (googleMapsUrl) return googleMapsUrl;
  const q = [name, area, city].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

/** "Search nearby" centred on a point, e.g. term = "pubs". */
export function nearbySearchUrl(term, point, zoom = 16) {
  return `https://www.google.com/maps/search/${encodeURIComponent(term)}/@${point.lat},${point.lng},${zoom}z`;
}

/**
 * Open outside the app without replacing it. A temporary <a target="_blank">
 * click is used instead of window.open(url, '_blank', 'noopener'), because that
 * form always returns null, so a "popup blocked" check cannot be done with it.
 * On phones this hands off to the Google Maps app when installed.
 */
export function openExternal(url) {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
