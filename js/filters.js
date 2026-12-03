// filters.js: the category chip row shared by the Map and List screens.
// Both rows stay in sync because they read and write the same state.

import { el, chipGroup } from './ui.js';
import { state, on, setCategoryFilter, setScoreView, setNearby, setting, mateLabel, startLocationWatch, FILTER_CATEGORIES, CATEGORY_LABELS } from './store.js';

/** Both / Mine / Mate, then Nearby (Anywhere / ~5 / ~10 / ~15 min), then categories (none selected = all). */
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
    wrap.replaceChildren(view, nearby, chipGroup({
      label: 'Filter by category',
      selected,
      options: FILTER_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })),
      onChange: (set) => setCategoryFilter(new Set(set)),
    }));
  };
  on('filters', render);
  on('trip', render); // the mate's name can change with the trip
  on('settings', render);
  render();
  return wrap;
}
