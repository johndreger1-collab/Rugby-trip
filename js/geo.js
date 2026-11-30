// geo.js: distances, walking-time estimates and the phone's location.
// All estimates are straight-line distance x detour factor, so they are always shown with "~".

import { CONFIG } from './config.js';

const EARTH_RADIUS_M = 6371000;

/** Straight-line distance in metres between two { lat, lng } points (haversine). */
export function haversineMeters(a, b) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** Estimated walking minutes for a straight-line distance. */
export function walkMinutesEstimate(straightMeters, {
  detourFactor = CONFIG.DETOUR_FACTOR,
  metersPerMinute = CONFIG.WALK_METERS_PER_MINUTE,
} = {}) {
  return (straightMeters * detourFactor) / metersPerMinute;
}

/** "~8 min" style label. Under a minute shows "~1 min". */
export function formatWalk(minutes) {
  return `~${Math.max(1, Math.round(minutes))} min`;
}

/** "~350 m" / "~1.2 km" style label. */
export function formatDistance(meters) {
  if (meters < 1000) return `~${Math.round(meters / 10) * 10} m`;
  if (meters < 10000) return `~${(meters / 1000).toFixed(1)} km`;
  return `~${Math.round(meters / 1000).toLocaleString('en-GB')} km`;
}

/** Tooltip text explaining the estimate (shown once per screen). */
export const ESTIMATE_NOTE = 'Estimated from straight-line distance. Hills, lanes and crossings can make the real walk longer.';

/**
 * Ask the browser for the phone's location.
 * Resolves { lat, lng, accuracy, ms }; rejects with a friendly Error.
 */
export function getPosition({ timeoutMs = 15000, highAccuracy = true } = {}) {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('This browser cannot share location.'));
    const started = performance.now();
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({
        lat: p.coords.latitude,
        lng: p.coords.longitude,
        accuracy: Math.round(p.coords.accuracy),
        ms: Math.round(performance.now() - started),
      }),
      (err) => {
        const messages = {
          1: 'Location permission was denied. Allow location for this site in your browser settings.',
          2: 'Your location could not be found. Try near a window or outside.',
          3: 'Finding your location took too long. Try again.',
        };
        reject(new Error(messages[err.code] || 'Location failed.'));
      },
      { enableHighAccuracy: highAccuracy, timeout: timeoutMs, maximumAge: 30000 },
    );
  });
}
