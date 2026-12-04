// filters.js: the category chip row shared by the Map and List screens.
// Both rows stay in sync because they read and write the same state.

import { el, chipGroup } from './ui.js';
import { state, on, setCategoryFilter, setScoreView, setNearby, setting, mateLabel, startLocationWatch, FILTER_CATEGORIES, CATEGORY_LABELS, matchDay, venuePoint, setMatchFilter, NEAR_GROUND_MINUTES } from './store.js';

/** (Match day filters,) Both / Mine / Mate, Nearby (Anywhere / ~5 / ~10 / ~15 min), then categories (none selected = all). */
export function filterBar() {
  const wrap = el('div', { class: 'filter-bar' });
  const render = () => {
    const selected = new Set(state.filters.categories);
    const view = chipGroup({
      label: 'Whose scores',
      multi: false,
      selected: new Set([state.scoreView]),
      options: [{ value: 'both', label: 'Both' }, { value: 'mine', label: 'Mine' }, { value: 'mate', label: mateLabel() }],
      onChange: (set) => setScoreView([...set][0]),
    });
    view.classList.add('chips--view');
    // Nearby: off, or only places within ~5 / 10 / 15 min estimated walk (sorted nearest first).
    const def = setting('NearbyDefaultMinutes', 10);
    const radii = [...new Set([5, 10, 15, def])].sort((x, y) => x - y);
    const nearby = chipGroup({
      label: 'Nearby',
      multi: false,
      selected: new Set([state.nearbyMinutes || 0]),
      options: [{ value: 0, label: 'Anywhere' }, ...radii.map((m) => ({ value: m, label: `📍 ~${m} min` }))],
      onChange: (set) => { const m = [...set][0]; if (m) startLocationWatch(); setNearby(m); },
    });
    nearby.classList.add('chips--view');
    // Match day (section 8): near the ground, and places without queue / ticket-only warnings.
    let match = null;
    if (matchDay().active) {
      const opts = [];
      if (venuePoint()) opts.push({ value: 'nearGround', label: `🏟 Near the ground (~${NEAR_GROUND_MINUTES} min)` });
      opts.push({ value: 'easyIn', label: '🚪 Easy to get into' });
      const sel = new Set(Object.keys(state.matchFilters).filter((k) => state.matchFilters[k]));
      match = chipGroup({
        label: 'Match day filters', selected: sel, options: opts,
        onChange: (set) => { ['nearGround', 'easyIn'].forEach((k) => { if (state.matchFilters[k] !== set.has(k)) setMatchFilter(k, set.has(k)); }); },
      });
      match.classList.add('chips--view', 'chips--match');
    }
    wrap.replaceChildren(...[match, view, nearby].filter(Boolean), chipGroup({
      label: 'Filter by category',
      selected,
      options: FILTER_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })),
      onChange: (set) => setCategoryFilter(new Set(set)),
    }));
  };
  on('filters', render);
  on('trip', render); // the mate's name can change with the trip
  on('settings', render);
  on('tripinfo', render); // venue or kickoff changed
  setInterval(render, 60000); // match-day mode starts and ends with the clock
  render();
  return wrap;
}
