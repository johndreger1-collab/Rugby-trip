// place-card.js: the bottom sheet shown when a pin or list row is tapped, and
// the score badge used by both the card and the list.
// Buttons: Rate (or Edit my rating / New visit) | Mark Been | Skip | Add to route | Go | View in Google Maps | Edit details | Move pin.
// Unvisited places also get "Want to try?" (1-4, per person). Opened from a list,
// the card has ‹ Prev / Next › to step through the places without closing it.

import { api } from './api.js';
import { el, openSheet, withBusy, toast } from './ui.js';
import { state, on, CATEGORY_LABELS, walkLabel, hasCoords, thresholds, cityName, placeById, displayedScore, myEntry, desireAverage, setDesire, setting, me, myMark, logCheckIn, activeRoute, createRoute, editRoute, routeOps } from './store.js';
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

/**
 * "Want to try?" 1-4 buttons (section 4.5). Only for places nobody has rated yet.
 * Taps show at once; saving happens in the background (store.setDesire).
 */
function desireRow(p) {
  const mine = (p.desireToTry || {})[me()] ?? null;
  const avg = desireAverage(p);
  return el('div', { class: 'desire', role: 'group', 'aria-label': 'How much do you want to try it' },
    el('span', { class: 'desire__label' }, 'Want to try?'),
    [1, 2, 3, 4].map((v) => el('button', {
      class: 'desire__btn', type: 'button', 'aria-pressed': String(mine === v), title: ['', 'Not fussed', 'Maybe', 'Keen', 'Must go'][v],
      onclick: () => setDesire(p.placeId, mine === v ? null : v), // tap again to clear
    }, String(v))),
    el('span', { class: 'muted small' }, avg === null ? '1 = not fussed, 4 = must go' : `group ${avg.toFixed(1).replace(/\.0$/, '')}`));
}

/** Mark Been (ARRIVE check-in) / Skip, each with Undo. */
function visitButtons(p) {
  const arrived = myMark(p.placeId, 'ARRIVE');
  const skipped = myMark(p.placeId, 'SKIP');
  const mark = (type, label) => async (e) => {
    await withBusy(e.currentTarget, async () => {
      const saved = await logCheckIn(type, { placeId: p.placeId });
      toast(label, 'ok', 5000, { label: 'Undo', onClick: () => undo(saved) });
    });
  };
  const undo = (c) => withBusy(null, async () => { await logCheckIn('UNDO', { value: c.checkInId }); toast('Undone', 'ok'); });
  return [
    arrived
      ? el('button', { class: 'btn btn--quiet', onclick: () => undo(arrived) }, '↺ Undo "I\'m here"')
      : el('button', { class: 'btn btn--quiet', onclick: mark('ARRIVE', `Checked in at ${p.name}`) }, '✓ Mark Been'),
    skipped
      ? el('button', { class: 'btn btn--quiet', onclick: () => undo(skipped) }, '↺ Undo skip')
      : (p.status === 'Want' ? el('button', { class: 'btn btn--quiet', onclick: mark('SKIP', `Skipped ${p.name}`) }, '✗ Skip') : null),
  ];
}

export function statusChip(place) {
  if (place.category === 'Anchor') return null;
  return el('span', { class: `status status--${place.status.toLowerCase()}` }, place.status);
}

/** "＋ Add to route" (to the route open on the Route tab; a first route is created if needed). */
function routeButton(p) {
  const route = activeRoute();
  const at = route ? route.stops.findIndex((s) => s.placeId === p.placeId) : -1;
  if (at >= 0) {
    return el('button', {
      class: 'btn btn--quiet',
      onclick: () => { editRoute(route.routeId, routeOps.remove(p.placeId)); toast(`Removed from ${route.name}`, 'ok'); },
    }, `On ${route.name} (stop ${at + 1}) · remove`);
  }
  return el('button', {
    class: 'btn btn--quiet',
    onclick: (e) => withBusy(e.currentTarget, async () => {
      const r = activeRoute() || await createRoute('Crawl');
      editRoute(r.routeId, routeOps.add(p.placeId));
      toast(`Added to ${r.name} as stop ${(activeRoute()?.stops.length) || 1}`, 'ok', 5000, {
        label: 'Undo', onClick: () => editRoute(r.routeId, routeOps.remove(p.placeId)),
      });
    }),
  }, '＋ Add to route');
}

/** Directions destination: coordinates when known, else the name + area + city as text. */
function goDestination(p) {
  return hasCoords(p) ? { lat: p.lat, lng: p.lng } : [p.name, p.area, cityName()].filter(Boolean).join(', ');
}

/**
 * Open the card for a place.
 * sequence: placeIds in the order the user sees them (List order, route stops, ...).
 *   With one, the card gets ‹ Prev / Next › and "3 of 29", so a run of places can be
 *   rated, marked or tidied without closing the card each time. Arrow keys work too.
 * onNavigate(place): called when Prev/Next shows another place (the map follows it).
 * onChanged(saved): after an edit/move. Returns the sheet.
 */
export function openPlaceCard(place, opts = {}) {
  const { onChanged, onClose, fallbackCenter, sequence, onNavigate } = opts;
  let sheet;
  let currentId = place.placeId;
  const seq = Array.isArray(sequence) && sequence.length > 1 && sequence.includes(place.placeId) ? sequence : null;
  const cur = () => placeById(currentId) || place;

  /** The nearest place in the sequence, in this direction, that still exists. */
  function neighbour(delta) {
    if (!seq) return null;
    for (let i = seq.indexOf(currentId) + delta; i >= 0 && i < seq.length; i += delta) {
      const p = placeById(seq[i]);
      if (p) return p;
    }
    return null;
  }

  function navBar() {
    if (!seq) return null;
    const prev = neighbour(-1);
    const next = neighbour(1);
    return el('div', { class: 'card-nav', role: 'navigation', 'aria-label': 'Browse places' },
      el('button', { class: 'btn btn--quiet card-nav__btn', disabled: !prev, 'aria-label': prev ? `Previous: ${prev.name}` : 'No previous place', onclick: () => go(-1) }, '‹ Prev'),
      el('span', { class: 'card-nav__pos' }, `${seq.indexOf(currentId) + 1} of ${seq.length}`),
      el('button', { class: 'btn card-nav__btn', disabled: !next, 'aria-label': next ? `Next: ${next.name}` : 'No next place', onclick: () => go(1) }, 'Next ›'));
  }

  /** Show the next/previous place in the same sheet (no close and reopen). */
  function go(delta) {
    const p = neighbour(delta);
    if (!p) return;
    currentId = p.placeId;
    lastWalk = walkLabel(p);
    sheet.setTitle(p.name);
    draw();
    sheet.body.scrollTop = 0;
    onNavigate?.(p);
  }

  function draw() {
    if (document.body.contains(sheet.body)) sheet.body.replaceChildren(build(cur()));
  }

  function build(p) {
    const walk = walkLabel(p);
    const scores = p.personScores || [];
    const unconfirmed = hasCoords(p) && !p.coordConfirmed;

    return el('div', { class: 'stack' },
      navBar(),
      el('p', { class: 'card-meta' },
        el('span', {}, CATEGORY_LABELS[p.category] || p.category),
        p.area ? el('span', {}, p.area) : null,
        statusChip(p)),

      p.category === 'Anchor' ? null : el('div', { class: 'score-row' },
        scoreBadge(p, 'badge--lg', p.blendedScore),
        el('div', { class: 'score-row__people' },
          scores.length ? scores.map(personLine) : el('span', { class: 'muted' }, 'Not rated yet'),
          p.split ? el('span', { class: 'split-flag' }, '⚡ Split decision') : null)),

      p.category !== 'Anchor' && !scores.length && p.status !== 'Skipped' ? desireRow(p) : null,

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
          : el('button', { class: 'btn', onclick: () => rate('new') }, '★ Rate'),
        visitButtons(p),
        routeButton(p)),

      el('div', { class: 'actions' },
        el('button', { class: 'btn', onclick: () => openExternal(directionsUrl(goDestination(p))) }, '🚶 Go'),
        el('button', { class: 'btn btn--quiet', onclick: () => openExternal(placeUrl({ name: p.name, area: p.area, city: cityName(), googleMapsUrl: p.googleMapsUrl })) }, 'View in Google Maps'),
        el('button', { class: 'btn btn--quiet', onclick: () => { sheet.close(); openPlaceDetails({ mode: 'edit', place: p, onSaved: reopen }); } }, 'Edit details'),
        el('button', { class: 'btn btn--quiet', onclick: () => { sheet.close(); openMovePin(p, { fallbackCenter, onSaved: reopen }); } }, hasCoords(p) ? 'Move pin' : 'Set pin')),

      // A second Next at the bottom, where the thumb is after scrolling down.
      seq && neighbour(1) ? el('button', { class: 'btn btn--wide card-nav__bottom', onclick: () => go(1) }, `Next: ${neighbour(1).name} ›`) : null,
    );
  }

  /** Same options, now centred on another place (keeps the sequence). */
  const reopenAt = (p) => openPlaceCard(p, { ...opts });

  function rate(mode) {
    const p = cur();
    const next = neighbour(1);
    sheet.close();
    openRateForm(p, {
      mode,
      onSaved: () => reopenAt(placeById(p.placeId) || p),
      // "Save & next": straight on to the next place's card.
      onSaveNext: next ? () => { onNavigate?.(next); reopenAt(placeById(next.placeId) || next); } : null,
    });
  }

  function reopen(saved) {
    onChanged?.(saved);
    reopenAt(placeById(saved.placeId) || saved);
  }

  // Keep the open card current: background saves, polls and check-ins all emit events.
  let lastWalk = walkLabel(place);
  const onPosition = () => { const w = walkLabel(cur()); if (w !== lastWalk) { lastWalk = w; draw(); } };
  const refresh = () => { if (placeById(currentId)) draw(); };
  const onKey = (e) => {
    if (!seq || e.target.closest?.('input, textarea, select')) return;
    if (e.key === 'ArrowRight') go(1);
    if (e.key === 'ArrowLeft') go(-1);
  };
  document.addEventListener('keydown', onKey);
  const unsubscribe = [on('places', refresh), on('checkins', refresh), on('routes', refresh), on('position', onPosition)];
  sheet = openSheet({
    title: place.name, content: build(place),
    onClose: () => { unsubscribe.forEach((u) => u()); document.removeEventListener('keydown', onKey); onClose?.(); },
  });
  return sheet;
}

function nameFor(email) {
  const m = state.trip?.members?.find((x) => x.email.toLowerCase() === String(email).toLowerCase());
  return m ? m.displayName : String(email || 'someone').split('@')[0];
}
