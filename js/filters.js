// filters.js: the category chip row shared by the Map and List screens.
// Both rows stay in sync because they read and write the same state.

import { el, chipGroup } from './ui.js';
import { state, on, setCategoryFilter, setScoreView, mateLabel, FILTER_CATEGORIES, CATEGORY_LABELS } from './store.js';

/** The Both / Mine / Mate switch, then the category chips (none selected = show everything). */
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
    wrap.replaceChildren(view, chipGroup({
      label: 'Filter by category',
      selected,
      options: FILTER_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })),
      onChange: (set) => setCategoryFilter(new Set(set)),
    }));
  };
  on('filters', render);
  on('trip', render); // the mate's name can change with the trip
  render();
  return wrap;
}
