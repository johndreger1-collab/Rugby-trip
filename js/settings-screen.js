// settings-screen.js: the Settings sheet (section 5.3) and the rating-question
// editor (section 4.4). Everyone can look; only app owners (ALLOWED_EMAILS) can save.

import { api } from './api.js';
import { el, toast, withBusy, openSheet, field, chipGroup } from './ui.js';
import { state, emit, loadCriteria, CATEGORY_LABELS, FILTER_CATEGORIES } from './store.js';

// Section 5.3 keys shown here, grouped.
const GROUPS = [
  ['Score colours', [
    ['ScoreRed', 'Lowest band ends at (red / orange)', 'number'], ['ScoreAmber', 'Second band ends at', 'number'],
    ['ScoreLightGreen', 'Third band ends at (above this = top band)', 'number'], ['SplitThreshold', 'Split decision when scores differ by', 'number']]],
  ['Walking estimates', [
    ['WalkMetersPerMinute', 'Walking speed (metres per minute)', 'number'], ['DetourFactor', 'Detour factor (streets vs straight line)', 'number', '0.1'],
    ['NearbyDefaultMinutes', 'Default Nearby radius (minutes)', 'number']]],
  ['Match day', [
    ['MatchDayWindowHoursBefore', 'Match-day mode starts (hours before kickoff)', 'number'],
    ['MatchDayWindowHoursAfter', 'and ends (hours after kickoff)', 'number']]],
  ['Other', [
    ['RefreshSeconds', 'Live refresh every (seconds, min 10)', 'number'], ['Currency', 'Currency (3 letters)', 'text'],
    ['SessionDays', 'Stay signed in for (days)', 'number']]],
  ['Pacing nudges (v1.1)', [
    ['PacingEnabled', 'Show pacing nudges (food stop, winding down)', 'bool'],
    ['PacingFoodNudgeDrinks', 'Suggest food after this many drinks without eating', 'number'],
    ['PacingWindDownHour', 'Winding-down suggestions from (hour, 0-23)', 'number']]],
  ['Tag choices (comma-separated)', [
    ['LocalTagOptions', 'Local tags', 'list'], ['MatchDayTagOptions', 'Match-day tags', 'list']]],
];

export function openSettings() {
  const owner = !!state.me?.isAppOwner;
  const inputs = {};
  const s = state.settings || {};
  const groups = GROUPS.map(([title, keys]) => el('fieldset', { class: 'settings-group' }, el('legend', {}, title),
    keys.map(([key, label, type, step]) => {
      const v = s[key];
      if (type === 'bool') {
        const box = el('input', { type: 'checkbox', checked: !!v, disabled: !owner });
        inputs[key] = { input: box, type };
        return el('label', { class: 'toggle' }, box, el('span', {}, label));
      }
      const input = el('input', {
        type: type === 'number' ? 'number' : 'text', inputmode: type === 'number' ? 'decimal' : null, step: step || (type === 'number' ? '1' : null),
        value: Array.isArray(v) ? v.join(', ') : (v ?? ''), disabled: !owner,
      });
      inputs[key] = { input, type };
      return field(label, input);
    })));

  const saveBtn = el('button', { class: 'btn btn--wide', type: 'submit' }, 'Save settings');
  const form = el('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); save(); } },
    owner ? null : el('p', { class: 'warn-line' }, 'Only app owners can change settings. Ask the trip owner.'),
    groups, owner ? el('div', { class: 'sheet__actions' }, saveBtn) : null,
    criteriaEditor(owner));

  openSheet({ title: '⚙ Settings', tall: true, content: form });

  async function save() {
    const changes = {};
    for (const [key, { input, type }] of Object.entries(inputs)) {
      const old = s[key];
      if (type === 'bool') { if (input.checked !== !!old) changes[key] = input.checked; continue; }
      const raw = input.value.trim();
      if (type === 'number') { if (raw !== '' && Number(raw) !== old) changes[key] = Number(raw); }
      else if (type === 'list') { const list = raw.split(',').map((x) => x.trim().toLowerCase().replace(/\s+/g, '_')).filter(Boolean); if (list.join() !== (old || []).join()) changes[key] = list; }
      else if (raw !== old) changes[key] = raw;
    }
    if (!Object.keys(changes).length) return toast('Nothing changed.', 'info');
    await withBusy(saveBtn, async () => {
      state.settings = await api('saveSettings', changes);
      emit('settings');
      toast('Settings saved. Other phones pick them up within about 20 seconds.', 'ok', 6000);
    });
  }
}

/** Per-category question list: rename, reweight, switch off, add. Saved one category at a time. */
function criteriaEditor(owner) {
  const box = el('div', { class: 'stack-sm' });
  const wrap = el('section', { class: 'stack-sm' },
    el('h3', { class: 'section-title' }, 'Rating questions'),
    el('p', { class: 'muted small' }, 'Switching a question off hides it from new ratings; old ratings keep their answers. Weight 2 counts double, 0 not at all.'),
    box);
  const cat = new Set(['Pub']);
  let all = null;
  let rows = [];

  const draw = () => {
    if (!all) { box.replaceChildren(el('p', { class: 'muted' }, 'Loading…')); return; }
    const category = [...cat][0];
    rows = (all[category] || []).map((c) => ({ ...c }));
    const list = el('div', { class: 'stack-sm' });
    const drawRows = () => list.replaceChildren(...rows.map((r) => el('div', { class: `crit-row${r.active ? '' : ' crit-row--off'}` },
      el('input', { type: 'text', value: r.label, maxlength: 60, disabled: !owner, 'aria-label': 'Question', oninput: (e) => { r.label = e.target.value; } }),
      el('input', { type: 'number', value: r.weight, min: 0, max: 10, step: 0.5, disabled: !owner, 'aria-label': `Weight for ${r.label}`, oninput: (e) => { r.weight = e.target.value; } }),
      el('label', { class: 'crit-on' }, el('input', { type: 'checkbox', checked: r.active, disabled: !owner, onchange: (e) => { r.active = e.target.checked; drawRows(); } }), 'On'))));
    drawRows();
    const addBtn = el('button', { class: 'btn btn--quiet', type: 'button', onclick: () => { rows.push({ key: '', label: 'New question', weight: 1, active: true }); drawRows(); list.lastChild?.querySelector('input')?.select(); } }, '＋ Add question');
    const saveBtn = el('button', { class: 'btn', type: 'button' }, `Save ${CATEGORY_LABELS[category]} questions`);
    saveBtn.addEventListener('click', () => withBusy(saveBtn, async () => {
      all[category] = await api('saveCriteria', { category, items: rows.map((r) => ({ key: r.key, label: r.label.trim(), weight: Number(r.weight), active: r.active })) });
      await loadCriteria();
      toast('Questions saved', 'ok');
      draw();
    }));
    box.replaceChildren(
      chipGroup({ label: 'Category', multi: false, selected: cat, options: FILTER_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })), onChange: draw }),
      el('div', { class: 'crit-head muted small' }, el('span', {}, 'Question'), el('span', {}, 'Weight'), el('span', {}, '')),
      list,
      owner ? el('div', { class: 'actions' }, addBtn, saveBtn) : null);
  };
  api('getAllCriteria').then((c) => { all = c; draw(); }).catch((err) => box.replaceChildren(el('p', { class: 'warn-line' }, err.message)));
  draw();
  return wrap;
}
