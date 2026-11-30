// place-card.js: the bottom sheet shown when a pin or list row is tapped, and
// the score badge used by both the card and the list.
// Buttons: Go (walking directions) | View in Google Maps | Edit | Move pin.
// Rate, Mark Been, Skip and Add to route arrive in Phases 3-5.

import { el, openSheet } from './ui.js';
import { state, CATEGORY_LABELS, walkLabel, hasCoords, thresholds, cityName, placeById } from './store.js';
import { scoreBand } from './map.js';
import { directionsUrl, placeUrl, openExternal } from './links.js';
import { ESTIMATE_NOTE } from './geo.js';
import { openPlaceDetails, openMovePin } from './place-form.js';

const tagLabel = (t) => t.replace(/_/g, ' ');
const HIGHLIGHT_MATCH_TAGS = ['ticket_only', 'queue_risk', 'cash_only', 'away_fans_welcome'];

/** Coloured badge with the number (or "–" when unrated). Never colour alone. */
export function scoreBadge(place, size = '') {
  if (place.category === 'Anchor') return el('span', { class: `badge badge--anchor ${size}`, title: 'Landmark (not rated)' }, '⚑');
  const band = scoreBand(place.blendedScore, thresholds());
  const label = place.blendedScore === null ? '–' : String(place.blendedScore);
  return el('span', { class: `badge badge--${band} ${size}`, title: place.blendedScore === null ? 'Not rated yet' : `Blended score ${label} of 100` }, label);
}

export function statusChip(place) {
  if (place.category === 'Anchor') return null;
  return el('span', { class: `status status--${place.status.toLowerCase()}` }, place.status);
}

/** Directions destination: coordinates when known, else the name + area + city as text. */
function goDestination(p) {
  return hasCoords(p) ? { lat: p.lat, lng: p.lng } : [p.name, p.area, cityName()].filter(Boolean).join(', ');
}

/**
 * Open the card for a place. onChanged() runs after an edit/move so the
 * caller can re-select or re-centre. Returns the sheet.
 */
export function openPlaceCard(place, { onChanged, onClose, fallbackCenter } = {}) {
  let sheet;

  function build(p) {
    const walk = walkLabel(p);
    const scores = p.personScores || [];
    const unconfirmed = hasCoords(p) && !p.coordConfirmed;

    return el('div', { class: 'stack' },
      el('p', { class: 'card-meta' },
        el('span', {}, CATEGORY_LABELS[p.category] || p.category),
        p.area ? el('span', {}, p.area) : null,
        statusChip(p)),

      p.category === 'Anchor' ? null : el('div', { class: 'score-row' },
        scoreBadge(p, 'badge--lg'),
        el('div', { class: 'score-row__people' },
          scores.length
            ? scores.map((s) => el('span', { class: 'person-score' }, `${s.displayName} ${s.score === null ? '–' : s.score}`,
              s.wouldReturn ? el('span', { class: 'muted' }, ` · return: ${s.wouldReturn}`) : null))
            : el('span', { class: 'muted' }, 'Not rated yet'),
          p.split ? el('span', { class: 'split-flag' }, '⚡ Split decision') : null)),

      el('p', { class: 'walk', title: walk ? ESTIMATE_NOTE : '' },
        walk ? `${walk} walk from you (estimate)` : (state.locationError ? state.locationError : (hasCoords(p) ? 'Finding your location…' : ''))),

      !hasCoords(p) ? el('p', { class: 'warn-line' }, '📍 No location yet. Use "Set pin" so it shows on the map.') : null,
      unconfirmed ? el('p', { class: 'warn-line' }, '📍 Location not confirmed. Check the pin with "Move pin".') : null,
      p.hoursNote ? el('p', { class: 'warn-line' }, el('span', { 'aria-hidden': 'true' }, '⚠ '), el('span', { class: 'sr-only' }, 'Hours note: '), p.hoursNote) : null,

      (p.localTags.length || p.matchDayTags.length) ? el('div', { class: 'tags' },
        p.matchDayTags.map((t) => el('span', { class: `tag-pill${HIGHLIGHT_MATCH_TAGS.includes(t) ? ' tag-pill--match' : ''}` }, tagLabel(t))),
        p.localTags.map((t) => el('span', { class: 'tag-pill' }, tagLabel(t)))) : null,

      p.notes ? el('p', { class: 'notes' }, p.notes) : null,
      p.address ? el('p', { class: 'muted small' }, p.address) : null,
      el('p', { class: 'muted small' }, p.source === 'Seed' ? 'From the seed list (check it is still current).' : `Added by ${nameFor(p.addedBy)}.`),

      el('div', { class: 'actions' },
        el('button', { class: 'btn', onclick: () => openExternal(directionsUrl(goDestination(p))) }, '🚶 Go'),
        el('button', { class: 'btn btn--quiet', onclick: () => openExternal(placeUrl({ name: p.name, area: p.area, city: cityName(), googleMapsUrl: p.googleMapsUrl })) }, 'View in Google Maps'),
        el('button', { class: 'btn btn--quiet', onclick: () => { sheet.close(); openPlaceDetails({ mode: 'edit', place: p, onSaved: reopen }); } }, 'Edit'),
        el('button', { class: 'btn btn--quiet', onclick: () => { sheet.close(); openMovePin(p, { fallbackCenter, onSaved: reopen }); } }, hasCoords(p) ? 'Move pin' : 'Set pin')),
    );
  }

  function reopen(saved) {
    onChanged?.(saved);
    openPlaceCard(placeById(saved.placeId) || saved, { onChanged, onClose, fallbackCenter });
  }

  sheet = openSheet({ title: place.name, content: build(place), onClose });
  return sheet;
}

function nameFor(email) {
  const m = state.trip?.members?.find((x) => x.email.toLowerCase() === String(email).toLowerCase());
  return m ? m.displayName : String(email || 'someone').split('@')[0];
}
