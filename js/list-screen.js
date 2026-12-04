// list-screen.js: the same places as the map, as a sortable list with the same filters.

import { el, field } from './ui.js';
import { state, on, filteredPlaces, walkLabel, distanceMeters, hasCoords, CATEGORY_LABELS, displayedScore, matchDay } from './store.js';
import { matchBanner } from './matchday.js';
import { openPlaceCard, scoreBadge, statusChip } from './place-card.js';
import { filterBar } from './filters.js';
import { ESTIMATE_NOTE } from './geo.js';

const STATUS_ORDER = { Want: 0, Been: 1, Skipped: 2 };

const SORTS = {
  score: (a, b) => (displayedScore(b) ?? -1) - (displayedScore(a) ?? -1) || a.name.localeCompare(b.name),
  distance: (a, b) => (distanceMeters(a) ?? Infinity) - (distanceMeters(b) ?? Infinity) || a.name.localeCompare(b.name),
  status: (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name),
  name: (a, b) => a.name.localeCompare(b.name),
};

export function initListScreen(root, { onShowOnMap } = {}) {
  const sort = el('select', { 'aria-label': 'Sort by', onchange: () => { state.sort = sort.value; render(); } },
    el('option', { value: 'score' }, 'Best score'),
    el('option', { value: 'distance' }, 'Nearest (estimate)'),
    el('option', { value: 'status' }, 'Status'),
    el('option', { value: 'name' }, 'Name'));
  sort.value = state.sort;
  const summary = el('p', { class: 'muted small', title: ESTIMATE_NOTE });
  const list = el('ul', { class: 'place-list' });
  const landmarks = el('div', {});

  root.append(
    el('div', { class: 'list-head' }, filterBar(), matchBanner(), el('div', { class: 'list-tools' }, field('Sort', sort), summary)),
    list, landmarks);

  function row(p) {
    const walk = walkLabel(p);
    const flags = [
      !hasCoords(p) ? el('span', { class: 'flag', title: 'No location yet' }, '📍 no pin') : null,
      hasCoords(p) && !p.coordConfirmed ? el('span', { class: 'flag', title: 'Location not confirmed' }, '📍 check pin') : null,
      // Match day: show the whole hours note (section 8); other days just flag it.
      p.hoursNote ? el('span', { class: 'flag', title: p.hoursNote }, matchDay().active ? `⚠ ${p.hoursNote}` : '⚠ hours') : null,
      matchDay().active ? (p.matchDayTags || []).filter((t) => ['ticket_only', 'queue_risk', 'cash_only', 'away_fans_welcome'].includes(t))
        .map((t) => el('span', { class: 'flag flag--match' }, t.replace(/_/g, ' '))) : null,
      p.split ? el('span', { class: 'flag' }, '⚡ split') : null,
    ].flat().filter(Boolean);
    return el('li', {}, el('button', {
      class: `place-row${p.status === 'Skipped' ? ' place-row--faded' : ''}`,
      onclick: () => openPlaceCard(p, { onChanged: (saved) => onShowOnMap?.(saved, false) }),
    },
    scoreBadge(p),
    el('span', { class: 'place-row__main' },
      el('strong', { class: 'place-row__name' }, p.name),
      el('span', { class: 'place-row__meta' },
        [CATEGORY_LABELS[p.category], p.area, walk].filter(Boolean).join(' · ')),
      flags.length ? el('span', { class: 'place-row__flags' }, flags) : null),
    statusChip(p)));
  }

  function render() {
    const places = filteredPlaces();
    // Section 7: Nearby filters AND sorts by distance.
    const sortKey = state.nearbyMinutes ? 'distance' : state.sort;
    sort.disabled = !!state.nearbyMinutes;
    sort.value = sortKey;
    const choices = places.filter((p) => p.category !== 'Anchor').sort(SORTS[sortKey] || SORTS.score);
    const anchors = places.filter((p) => p.category === 'Anchor').sort(SORTS.name);
    const sortNote = state.sort === 'distance' && !state.myPos ? ' Turn on location to sort by distance.' : '';
    const nearbyNote = state.nearbyMinutes
      ? (state.myPos ? ` within ~${state.nearbyMinutes} min walk, nearest first` : '. Nearby is waiting for your location')
      : '';
    summary.textContent = `${choices.length} place${choices.length === 1 ? '' : 's'}${state.filters.categories.size ? ' (filtered)' : ''}${nearbyNote}. Walking times are estimates.${state.nearbyMinutes ? '' : sortNote}`;
    list.replaceChildren(...(choices.length ? choices.map(row)
      : [el('li', { class: 'empty' }, state.places.length ? 'Nothing matches these filters.' : 'No places yet. Add one from the Map tab.')]));
    landmarks.replaceChildren(...(anchors.length ? [el('h2', { class: 'section-title' }, 'Landmarks'), el('ul', { class: 'place-list' }, anchors.map(row))] : []));
  }

  // Location updates can be frequent; re-sort at most every 5 s.
  let lastPositionRender = 0;
  on('position', () => { if (Date.now() - lastPositionRender > 5000) { lastPositionRender = Date.now(); render(); } });
  on('places', render);
  on('filters', render);
  on('checkins', render);
  on('trip', render);
  render();
}
