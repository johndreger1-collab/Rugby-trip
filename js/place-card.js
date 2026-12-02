// place-card.js: the bottom sheet shown when a pin or list row is tapped, and
// the score badge used by both the card and the list.
// Buttons: Rate (or Edit my rating / New visit) | Go | View in Google Maps | Edit | Move pin.
// Unvisited places also get "Want to try?" (1-4, per person). Mark Been, Skip and
// Add to route arrive in Phases 4-5.

import { api } from './api.js';
import { el, openSheet, withBusy } from './ui.js';
import { state, CATEGORY_LABELS, walkLabel, hasCoords, thresholds, cityName, placeById, displayedScore, myEntry, desireAverage, reloadPlaces, setting } from './store.js';
import { openRateForm } from './rate-form.js';
import { scoreBand } from './map.js';
import { directionsUrl, placeUrl, openExternal } from './links.js';
import { ESTIMATE_NOTE } from './geo.js';
import { openPlaceDetails, openMovePin } from './place-form.js';

const tagLabel = (t) => t.replace(/_/g, ' ');
const HIGHLIGHT_MATCH_TAGS = ['ticket_only', 'queue_risk', 'cash_only', 'away_fans_welcome'];

/** Coloured badge with the number (or "–" when unrated). Never colour alone. */
export function scoreBadge(place, size = '', score = displayedScore(place)) {
  if (place.category === 'Anchor') return el('span', { class: `badge badge--anchor ${size}`, title: 'Landmark (not rated)' }, '⚑');
  const band = scoreBand(score, thresholds());
  const label = score === null ? '–' : String(score);
  return el('span', { class: `badge badge--${band} ${size}`, title: score === null ? 'Not rated yet' : `Score ${label} of 100` }, label);
}

/** One line per person: name, score, would-return, pint price, and their visit note. */
function personLine(s) {
  const extras = [
    s.wouldReturn ? `go back: ${s.wouldReturn}` : '',
    s.pintPrice !== null && s.pintPrice !== undefined ? `pint ${formatMoney(s.pintPrice)}` : '',
  ].filter(Boolean).join(' · ');
  return el('div', { class: 'person-score' },
    el('strong', {}, `${s.displayName} ${s.score === null ? '–' : s.score}`),
    extras ? el('span', { class: 'muted' }, ` · ${extras}`) : null,
    s.notes ? el('span', { class: 'person-note' }, `“${s.notes}”`) : null);
}

function formatMoney(n) {
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency: setting('Currency', 'GBP') }).format(n); }
  catch { return n.toFixed(2); }
}

/** "Want to try?" 1-4 buttons (section 4.5). Only for places nobody has rated yet. */
function desireRow(p, onChange) {
  const mine = (p.desireToTry || {})[state.me.email.toLowerCase()] ?? null;
  const avg = desireAverage(p);
  const row = el('div', { class: 'desire', role: 'group', 'aria-label': 'How much do you want to try it' },
    el('span', { class: 'desire__label' }, 'Want to try?'),
    [1, 2, 3, 4].map((v) => el('button', {
      class: 'desire__btn', type: 'button', 'aria-pressed': String(mine === v), title: ['', 'Not fussed', 'Maybe', 'Keen', 'Must go'][v],
      onclick: (e) => withBusy(e.currentTarget, async () => {
        await api('setDesireToTry', { placeId: p.placeId, value: mine === v ? null : v }); // tap again to clear
        await reloadPlaces();
        onChange();
      }),
    }, String(v))),
    el('span', { class: 'muted small' }, avg === null ? '1 = not fussed, 4 = must go' : `group ${avg.toFixed(1).replace(/\.0$/, '')}`));
  return row;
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
        scoreBadge(p, 'badge--lg', p.blendedScore),
        el('div', { class: 'score-row__people' },
          scores.length ? scores.map(personLine) : el('span', { class: 'muted' }, 'Not rated yet'),
          p.split ? el('span', { class: 'split-flag' }, '⚡ Split decision') : null)),

      p.category !== 'Anchor' && !scores.length && p.status !== 'Skipped' ? desireRow(p, () => reopenSame(p)) : null,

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

      p.category === 'Anchor' ? null : el('div', { class: 'actions' },
        myEntry(p)
          ? [el('button', { class: 'btn', onclick: () => rate('edit') }, '★ Edit my rating'),
            el('button', { class: 'btn btn--quiet', onclick: () => rate('new') }, '＋ New visit')]
          : el('button', { class: 'btn', onclick: () => rate('new') }, '★ Rate')),

      el('div', { class: 'actions' },
        el('button', { class: 'btn', onclick: () => openExternal(directionsUrl(goDestination(p))) }, '🚶 Go'),
        el('button', { class: 'btn btn--quiet', onclick: () => openExternal(placeUrl({ name: p.name, area: p.area, city: cityName(), googleMapsUrl: p.googleMapsUrl })) }, 'View in Google Maps'),
        el('button', { class: 'btn btn--quiet', onclick: () => { sheet.close(); openPlaceDetails({ mode: 'edit', place: p, onSaved: reopen }); } }, 'Edit'),
        el('button', { class: 'btn btn--quiet', onclick: () => { sheet.close(); openMovePin(p, { fallbackCenter, onSaved: reopen }); } }, hasCoords(p) ? 'Move pin' : 'Set pin')),
    );
  }

  function rate(mode) {
    sheet.close();
    openRateForm(p0(), { mode, onSaved: () => reopenSame(p0()) });
  }

  /** The latest copy of this place from state (after a reload). */
  function p0() { return placeById(place.placeId) || place; }

  /** Rebuild the open card in place, e.g. after "want to try" changes. */
  function reopenSame(p) {
    const fresh = placeById(p.placeId) || p;
    if (document.body.contains(sheet.body)) sheet.body.replaceChildren(build(fresh));
    else openPlaceCard(fresh, { onChanged, onClose, fallbackCenter });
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
