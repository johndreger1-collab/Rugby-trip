// home.js: "Get Me Home" (section 7). One tap from the app bar on any screen:
// an estimated walk to the lodging, Google Maps walking or public-transport
// directions, and the nearest station / tram stop from the trip's landmarks.

import { el, openSheet } from './ui.js';
import { state, hasCoords, distanceMeters, legMinutes, cityName } from './store.js';
import { directionsUrl, openExternal } from './links.js';
import { formatWalk, formatDistance, haversineMeters, ESTIMATE_NOTE } from './geo.js';

const TRANSIT_RE = /station|tram|stop|rail|halt|metro|subway|underground|interchange|bus/i;

export function openGetMeHome({ onSetLodging } = {}) {
  const t = state.trip;
  const me = state.myPos;
  const lodging = t && t.lodgingLat !== null && t.lodgingLat !== undefined ? { lat: t.lodgingLat, lng: t.lodgingLng, name: t.lodgingName || 'Your lodging' } : null;
  const from = me || lodging;
  const stations = state.places
    .filter((p) => p.category === 'Anchor' && hasCoords(p) && TRANSIT_RE.test(p.name))
    .map((p) => ({ p, d: from ? haversineMeters(from, p) : null }))
    .sort((a, b) => (a.d ?? Infinity) - (b.d ?? Infinity));

  const parts = [];
  if (lodging) {
    const walk = me ? legMinutes(me, lodging) : null;
    parts.push(el('section', { class: 'home-card' },
      el('p', { class: 'home-card__name' }, `🏠 ${lodging.name}`),
      el('p', { class: 'home-card__walk', title: ESTIMATE_NOTE },
        walk !== null ? `${formatWalk(walk)} walk · ${formatDistance(haversineMeters(me, lodging))} (estimate)` : 'Turn on location to see how far it is.'),
      el('div', { class: 'stack-sm' },
        el('button', { class: 'btn btn--wide btn--big', onclick: () => openExternal(directionsUrl(lodging, { mode: 'walking' })) }, '🚶 Walk me home'),
        el('button', { class: 'btn btn--wide btn--quiet', onclick: () => openExternal(directionsUrl(lodging, { mode: 'transit' })) }, '🚆 Public transport'))));
  } else {
    const owner = t?.members?.find((m) => m.role === 'Owner');
    parts.push(el('section', { class: 'stack-sm' },
      el('p', { class: 'warn-line' }, 'No lodging set for this trip yet.'),
      t?.myRole === 'Owner'
        ? el('button', { class: 'btn btn--wide', onclick: () => { sheet.close(); onSetLodging?.(); } }, 'Set the lodging')
        : el('p', { class: 'muted' }, `Ask ${owner ? owner.displayName : 'the trip owner'} to set it on the Trip tab.`)));
  }

  if (stations.length) {
    const { p, d } = stations[0];
    parts.push(el('section', { class: 'stack-sm' },
      el('h3', { class: 'section-title' }, 'Nearest station or stop'),
      el('p', {}, el('strong', {}, p.name), d !== null && me ? ` · ${formatWalk(legMinutes(me, p))} walk (estimate)` : ''),
      el('div', { class: 'actions' },
        el('button', { class: 'btn btn--quiet', onclick: () => openExternal(directionsUrl(p, { mode: 'walking' })) }, '🚶 Walk there'),
        lodging ? el('button', { class: 'btn btn--quiet', onclick: () => openExternal(directionsUrl(lodging, { mode: 'transit', origin: p })) }, '🚆 From there home') : null)));
  } else {
    parts.push(el('p', { class: 'muted small' }, `Tip: add stations or tram stops as places with category "Anchor" (e.g. "Haymarket Station") and the nearest one shows here.${cityName() === 'Edinburgh' ? ' Importing the Edinburgh seed list adds them.' : ''}`));
  }
  if (!me) parts.push(el('p', { class: 'muted small' }, state.locationError || 'Finding your location…'));

  const sheet = openSheet({ title: 'Get me home', content: el('div', { class: 'stack' }, parts) });
  return sheet;
}
