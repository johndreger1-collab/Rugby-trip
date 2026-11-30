// filters.js: the category chip row shared by the Map and List screens.
// Both rows stay in sync because they read and write the same state.

import { el, chipGroup } from './ui.js';
import { state, on, setCategoryFilter, FILTER_CATEGORIES, CATEGORY_LABELS } from './store.js';

/** A chip row. No chips selected = show everything. */
export function filterBar() {
  const wrap = el('div', { class: 'filter-bar' });
  const render = () => {
    const selected = new Set(state.filters.categories);
    wrap.replaceChildren(chipGroup({
      label: 'Filter by category',
      selected,
      options: FILTER_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })),
      onChange: (set) => setCategoryFilter(new Set(set)),
    }));
  };
  on('filters', render);
  render();
  return wrap;
}
