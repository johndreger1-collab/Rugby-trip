/**
 * Geo.gs: geocoding, walking directions and Google Maps link resolving.
 *
 * Uses only Apps Script's built-in Maps service and UrlFetchApp: free, no API
 * key, with daily quotas on the Owner's account. Results are cached.
 */

var GEOCODE_CACHE_SECONDS = 21600; // 6 hours, the CacheService maximum

/**
 * Look up a place by name or address.
 * Returns { lat, lng, formattedAddress, matchNote, partialMatch } or null if nothing found.
 * bounds (optional) biases results: { swLat, swLng, neLat, neLng }.
 */
function geocodePlace_(query, bounds) {
  var q = str_(query, 300, true, 'Search text');
  var cache = CacheService.getScriptCache();
  var key = 'geo:' + sha256Hex_(q.toLowerCase() + JSON.stringify(bounds || null));
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);

  var geocoder = Maps.newGeocoder().setRegion('uk');
  if (bounds) geocoder.setBounds(bounds.swLat, bounds.swLng, bounds.neLat, bounds.neLng);
  var res = geocoder.geocode(q);

  var out = null;
  if (res.status === 'OK' && res.results && res.results.length) {
    var r = res.results[0];
    // location_type: ROOFTOP is exact; GEOMETRIC_CENTER / APPROXIMATE mean "check the pin".
    var locType = r.geometry.location_type;
    var note = locType === 'ROOFTOP' ? 'Exact address match' :
      locType === 'RANGE_INTERPOLATED' ? 'Close (interpolated on the street)' :
      'Approximate: check the pin';
    if (r.partial_match) note += '; partial match, check the name';
    out = {
      lat: r.geometry.location.lat,
      lng: r.geometry.location.lng,
      formattedAddress: r.formatted_address,
      matchNote: note,
      partialMatch: !!r.partial_match,
      locationType: locType,
      resultCount: res.results.length
    };
  } else if (res.status !== 'ZERO_RESULTS') {
    throw appError_('QUOTA', 'Geocoding failed (' + res.status + '). Try again later.');
  }

  cache.put(key, JSON.stringify(out), GEOCODE_CACHE_SECONDS);
  return out;
}

/**
 * Up to `max` geocoder matches for a name or address, best first.
 * Each: { lat, lng, formattedAddress, matchNote, partialMatch, locationType }.
 */
function geocodeCandidates_(query, bounds, max) {
  var q = str_(query, 300, true, 'Search text');
  var cache = CacheService.getScriptCache();
  var key = 'geoc:' + sha256Hex_(q.toLowerCase() + JSON.stringify(bounds || null));
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit).slice(0, max || 3);

  var geocoder = Maps.newGeocoder();
  if (bounds) geocoder.setBounds(bounds.swLat, bounds.swLng, bounds.neLat, bounds.neLng);
  var res = geocoder.geocode(q);
  if (res.status !== 'OK' && res.status !== 'ZERO_RESULTS') {
    throw appError_('QUOTA', 'Address lookup failed (' + res.status + '). Try again later, or drop a pin instead.');
  }
  var out = (res.results || []).slice(0, 5).map(function (r) {
    var locType = r.geometry.location_type;
    var note = locType === 'ROOFTOP' ? 'Exact address match' :
      locType === 'RANGE_INTERPOLATED' ? 'Close (interpolated on the street)' : 'Approximate: check the pin';
    if (r.partial_match) note += '; partial match, check the name';
    return {
      lat: r.geometry.location.lat, lng: r.geometry.location.lng, formattedAddress: r.formatted_address,
      matchNote: note, partialMatch: !!r.partial_match, locationType: locType
    };
  });
  cache.put(key, JSON.stringify(out), GEOCODE_CACHE_SECONDS);
  return out.slice(0, max || 3);
}

/**
 * Action: look up a place by name or address for the "type a name" add-place method.
 * Payload { tripId, query }. The search is biased to the trip's area: the box
 * around its places/venue/lodging, padded ~5 km, and the trip city is added to
 * the text if missing. Returns { query, candidates: [...] } (up to 3).
 */
function geocodePlace(caller, payload) {
  var tripId = str_(payload.tripId, 60, true, 'tripId');
  requireMember_(caller, tripId);
  var q = str_(payload.query, 200, true, 'Search text');
  var trip = table_('Trips').rows.filter(function (t) { return t.TripID === tripId; })[0];
  var city = trip ? trip.City : '';
  var full = city && q.toLowerCase().indexOf(city.toLowerCase()) === -1 ? q + ', ' + city : q;
  return { query: full, candidates: geocodeCandidates_(full, tripBounds_(tripId, trip), 3) };
}

/** Bounding box of the trip's known points, padded by about 5 km. Null if none. */
function tripBounds_(tripId, trip) {
  var pts = table_('Places').rows.filter(function (p) { return p.TripID === tripId && p.Lat !== null; })
    .map(function (p) { return [p.Lat, p.Lng]; });
  if (trip && trip.VenueLat !== null) pts.push([trip.VenueLat, trip.VenueLng]);
  if (trip && trip.LodgingLat !== null) pts.push([trip.LodgingLat, trip.LodgingLng]);
  if (!pts.length) return null;
  var lats = pts.map(function (p) { return p[0]; }), lngs = pts.map(function (p) { return p[1]; });
  var pad = 0.045; // ~5 km of latitude
  return {
    swLat: Math.min.apply(null, lats) - pad, swLng: Math.min.apply(null, lngs) - pad * 1.8,
    neLat: Math.max.apply(null, lats) + pad, neLng: Math.max.apply(null, lngs) + pad * 1.8
  };
}

/**
 * Walking time between two points. Each point is "lat,lng" or an address string.
 * Returns { seconds, text, meters, distanceText }.
 */
function getWalkingTime_(from, to) {
  var cache = CacheService.getScriptCache();
  var key = 'walk:' + sha256Hex_(String(from) + '|' + String(to));
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);

  var res = Maps.newDirectionFinder()
    .setOrigin(from)
    .setDestination(to)
    .setMode(Maps.DirectionFinder.Mode.WALKING)
    .getDirections();

  if (res.status !== 'OK' || !res.routes || !res.routes.length) {
    throw appError_('NOT_FOUND', 'No walking route found (' + res.status + ').');
  }
  var leg = res.routes[0].legs[0];
  var out = {
    seconds: leg.duration.value,
    text: leg.duration.text,
    meters: leg.distance.value,
    distanceText: leg.distance.text,
    startAddress: leg.start_address,
    endAddress: leg.end_address
  };
  cache.put(key, JSON.stringify(out), GEOCODE_CACHE_SECONDS);
  return out;
}

/**
 * Exact walking time between two { lat, lng } points (Maps.newDirectionFinder, free
 * with a daily quota). Cached 6 hours by rounded coordinates (about 1 m), so the
 * same leg asked for by both phones is looked up once. Returns { seconds, meters, text }.
 */
function walkBetween_(a, b) {
  var r = function (n) { return Math.round(Number(n) * 1e5) / 1e5; };
  var key = 'walkll:' + [r(a.lat), r(a.lng), r(b.lat), r(b.lng)].join(',');
  var cache = CacheService.getScriptCache();
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var res = Maps.newDirectionFinder()
    .setOrigin(r(a.lat), r(a.lng))
    .setDestination(r(b.lat), r(b.lng))
    .setMode(Maps.DirectionFinder.Mode.WALKING)
    .getDirections();
  if (res.status !== 'OK' || !res.routes || !res.routes.length) {
    if (/OVER_QUERY_LIMIT|OVER_DAILY_LIMIT/.test(res.status)) throw appError_('QUOTA', 'Google\'s daily walking-time limit was reached. Estimates (~) still work.');
    return null;
  }
  var leg = res.routes[0].legs[0];
  var out = { seconds: leg.duration.value, meters: leg.distance.value, text: leg.duration.text };
  cache.put(key, JSON.stringify(out), GEOCODE_CACHE_SECONDS);
  return out;
}

function point_(p, field) {
  var c = latLng_(p && p.lat, p && p.lng, field);
  if (c.lat === null) throw appError_('VALIDATION', field + ' needs a location.');
  return c;
}

/**
 * Action (v1.1): exact walking time between two points, e.g. "from me to the lodging".
 * Payload { tripId, from: { lat, lng }, to: { lat, lng } }. Returns { seconds, meters, text } or null.
 */
function getExactWalkingTime(caller, payload) {
  requireMember_(caller, payload.tripId);
  return walkBetween_(point_(payload.from, 'Start'), point_(payload.to, 'Destination'));
}

/**
 * Action (v1.1): exact walking times for each leg of a route (stops with a pin).
 * Payload { routeId, from?: { lat, lng } } (from = your location, added as a first leg).
 * Returns { legs: [{ fromPlaceId, toPlaceId, seconds, meters, text } | null ...], totalSeconds }.
 * Legs whose stops lack a pin, or which Google cannot route, come back as null.
 */
function getRouteWalkingTimes(caller, payload) {
  var route = routeOut_(requireRoute_(caller, payload.routeId));
  var places = {};
  table_('Places').rows.forEach(function (p) { if (p.TripID === route.tripId) places[p.PlaceID] = p; });
  var pts = route.stops.map(function (s) { var p = places[s.placeId]; return { id: s.placeId, lat: p ? p.Lat : null, lng: p ? p.Lng : null }; });
  if (payload.from) { var f = point_(payload.from, 'Start'); pts.unshift({ id: 'me', lat: f.lat, lng: f.lng }); }
  if (pts.length - 1 > 30) throw appError_('VALIDATION', 'Too many stops to time at once.');
  var legs = [], total = 0;
  for (var i = 1; i < pts.length; i++) {
    var a = pts[i - 1], b = pts[i];
    var t = a.lat === null || b.lat === null ? null : walkBetween_(a, b);
    legs.push(t ? { fromPlaceId: a.id, toPlaceId: b.id, seconds: t.seconds, meters: t.meters, text: t.text } : null);
    if (t) total += t.seconds;
  }
  return { legs: legs, totalSeconds: total };
}

// Only Google Maps hosts may be fetched, so the API cannot be used to fetch arbitrary URLs.
var MAPS_HOST_RE = /^https:\/\/(maps\.app\.goo\.gl|goo\.gl|(www\.|maps\.)?google\.[a-z.]{2,6})\//i;

/**
 * Action: turn a pasted Google Maps link into { name, lat, lng, resolvedUrl }.
 * Handles full links (@lat,lng and !3d..!4d..) and short maps.app.goo.gl links.
 */
function resolveMapsLink(caller, payload) {
  var url = str_(payload.url, 2000, true, 'Link');
  var match = url.match(/https:\/\/\S+/);
  if (!match) throw appError_('VALIDATION', 'That does not look like a link. Copy it from Google Maps\' Share button.');
  url = match[0];
  if (!MAPS_HOST_RE.test(url)) throw appError_('VALIDATION', 'Only Google Maps links are supported.');
  var pasted = url;

  // Follow short-link redirects ourselves, up to 5 hops, staying on Google hosts.
  for (var hop = 0; hop < 5 && !parseMapsUrl_(url); hop++) {
    var res = UrlFetchApp.fetch(url, { followRedirects: false, muteHttpExceptions: true });
    var headers = res.getHeaders();
    var next = headers.Location || headers.location;
    if (!next) break;
    // Google sometimes routes through a cookie consent page; take its "continue" target.
    var consent = String(next).match(/^https:\/\/consent\.google\.[a-z.]+\/.*[?&]continue=([^&]+)/i);
    if (consent) next = decodeURIComponent(consent[1]);
    if (!MAPS_HOST_RE.test(next)) break;
    url = next;
  }

  var parsed = parseMapsUrl_(url);
  if (!parsed) {
    throw appError_('VALIDATION', 'Could not find a location in that link. Try opening the place in Google Maps and sharing it again, or drop a pin instead.');
  }
  parsed.resolvedUrl = url;
  parsed.pastedUrl = pasted.length <= 1000 ? pasted : url.slice(0, 1000);
  return parsed;
}

/** Pure parser (no network) so it can be tested. Returns { name, lat, lng, precision } or null. */
function parseMapsUrl_(url) {
  var lat, lng, precision;
  // !3d<lat>!4d<lng> is the place's own pin; prefer it over the viewport centre.
  var pin = url.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  var view = url.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  var q = url.match(/[?&](?:q|query|destination|ll)=(-?\d+(?:\.\d+)?)(?:,|%2C)(-?\d+(?:\.\d+)?)/i);
  if (pin) { lat = pin[1]; lng = pin[2]; precision = 'place pin'; }
  else if (q) { lat = q[1]; lng = q[2]; precision = 'coordinates in link'; }
  else if (view) { lat = view[1]; lng = view[2]; precision = 'map centre: check the pin'; }
  else return null;

  lat = Number(lat); lng = Number(lng);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return null;

  var name = '';
  var nameMatch = url.match(/\/place\/([^\/@?]+)/);
  if (nameMatch) {
    try { name = decodeURIComponent(nameMatch[1].replace(/\+/g, ' ')); } catch (e) { name = nameMatch[1]; }
  }
  return { name: name, lat: lat, lng: lng, precision: precision };
}
