// checkin.js: the Check in sheet (map button) and the drink tally / mood panel
// (also on the Trip screen). Every tap is one append-only check-in with Undo.
// Section 9: this only collects data; pacing nudges switch on in v1.1.

import { el, toast, withBusy, openSheet, chipGroup } from './ui.js';
import {
  state, on, me, tally, moodOf, MOODS, logCheckIn, currentPlaceId, placeById, distanceMeters, hasCoords,
  CATEGORY_LABELS, walkLabel,
} from './store.js';
import { formatDistance } from './geo.js';
import { pacingStatus } from './pacing.js';

const DRINK_BUTTONS = [
  { type: 'PINT', label: '🍺 +Pint' },
  { type: 'WHISKY', label: '🥃 +Whisky' },
  { type: 'OTHER_DRINK', label: '🍹 +Other' },
  { type: 'FOOD', label: '🍔 +Food' },
];

function ago(iso) {
  if (!iso) return '';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return `${h} h ${min % 60} min ago`;
}

async function logWithUndo(btn, type, opts, label) {
  await withBusy(btn, async () => {
    const saved = await logCheckIn(type, opts);
    toast(label, 'ok', 5000, {
      label: 'Undo',
      onClick: () => withBusy(null, async () => { await logCheckIn('UNDO', { value: saved.checkInId }); toast('Undone', 'ok'); }),
    });
  });
}

/** One line per member: tonight's counts, last drink, mood. */
function tallyLines() {
  const members = state.trip?.members || [];
  return el('ul', { class: 'plain-list tally' }, members.map((m) => {
    const t = tally(m.email);
    const parts = [
      `${t.tonight.PINT} pint${t.tonight.PINT === 1 ? '' : 's'}`,
      `${t.tonight.WHISKY} whisk${t.tonight.WHISKY === 1 ? 'y' : 'ies'}`,
      t.tonight.OTHER_DRINK ? `${t.tonight.OTHER_DRINK} other` : '',
      `${t.tonight.FOOD} food`,
    ].filter(Boolean).join(' · ');
    const mood = moodOf(m.email);
    return el('li', {},
      el('strong', {}, m.email.toLowerCase() === me() ? 'You' : m.displayName), `: ${parts}`,
      el('span', { class: 'muted small tally__sub' },
        [t.lastDrinkAt ? `last drink ${ago(t.lastDrinkAt)}` : 'no drinks yet', mood ? `mood: ${mood}` : ''].filter(Boolean).join(' · ')));
  }));
}

/**
 * The drink buttons + mood chips + everyone's tally. Re-renders itself on new
 * check-ins (yours or, via the 20-second refresh, your mate's).
 * Returns { node, destroy }.
 */
export function tallyPanel() {
  const node = el('div', { class: 'stack-sm' });
  const render = () => {
    const here = currentPlaceId();
    const place = here ? placeById(here) : null;
    const myMood = moodOf(me());
    node.replaceChildren(
      el('div', { class: 'drink-grid' }, DRINK_BUTTONS.map((b) => el('button', {
        class: 'btn drink-btn', type: 'button',
        onclick: (e) => logWithUndo(e.currentTarget, b.type, { placeId: here || '' }, `${b.label.split(' ')[1].replace('+', '')} logged${place ? ` at ${place.name}` : ''}`),
      }, b.label))),
      el('div', { class: 'field' }, el('span', { class: 'field__label' }, 'How are you feeling?'),
        chipGroup({
          label: 'Mood', multi: false, selected: new Set(myMood ? [myMood] : []),
          options: MOODS.map((m) => ({ value: m, label: m })),
          onChange: (set) => { const v = [...set][0]; logWithUndo(null, 'MOOD', { value: v }, `Mood: ${v}`); },
        })),
      el('h3', { class: 'section-title' }, 'Tonight (last 12 hours)'),
      tallyLines(),
      el('p', { class: 'muted small' }, place ? `Drinks are logged at ${place.name} (your last check-in).` : 'Check in at a place to link drinks to it.'),
      el('p', { class: 'muted small pacing-status' }, pacingStatus().text),
    );
  };
  const offs = [on('checkins', render), on('trip', render), on('settings', render), on('pacing', render)];
  // "last drink N min ago" ticks on while it is on screen.
  const timer = setInterval(() => { if (document.body.contains(node)) render(); }, 60000);
  render();
  return { node, destroy: () => { offs.forEach((u) => u()); clearInterval(timer); } };
}

/** "Where are you?" list: the nearest places first (straight line), then the rest. */
function wherePanel(onDone) {
  const list = el('div', { class: 'stack-sm' });
  const render = () => {
    const here = currentPlaceId();
    const candidates = state.places.filter((p) => p.category !== 'Anchor')
      .map((p) => ({ p, d: distanceMeters(p) }))
      .sort((a, b) => (a.d ?? Infinity) - (b.d ?? Infinity) || a.p.name.localeCompare(b.p.name));
    const near = candidates.slice(0, 5);
    const rest = candidates.slice(5);
    const row = ({ p, d }) => el('button', {
      type: 'button', class: `list-btn${p.placeId === here ? ' list-btn--current' : ''}`,
      onclick: (e) => logWithUndo(e.currentTarget, 'ARRIVE', { placeId: p.placeId }, `Checked in at ${p.name}`).then(onDone),
    },
    el('strong', {}, p.placeId === here ? `📍 ${p.name} (you're here)` : p.name),
    el('span', { class: 'muted' }, [CATEGORY_LABELS[p.category], d !== null && hasCoords(p) ? `${formatDistance(d)} · ${walkLabel(p)}` : ''].filter(Boolean).join(' · ')));
    // replaceChildren does not flatten arrays or skip nulls, so do both first.
    list.replaceChildren(...[
      !state.myPos ? el('p', { class: 'muted small' }, state.locationError || 'Finding your location… (nearest places will move to the top)') : null,
      near.length ? near.map(row) : el('p', { class: 'muted' }, 'No places in this trip yet. Add one from the map first.'),
      rest.length ? el('details', {}, el('summary', { class: 'small' }, `All other places (${rest.length})`), el('div', { class: 'stack-sm' }, rest.map(row))) : null,
    ].flat().filter(Boolean));
  };
  const off = on('position', () => { if (!list.querySelector('details[open]')) render(); });
  render();
  return { node: list, destroy: off };
}

/** The map's Check in button. */
export function openCheckIn() {
  let sheet;
  const where = wherePanel(() => sheet?.close());
  const panel = tallyPanel();
  sheet = openSheet({
    title: 'Check in',
    tall: true,
    content: [
      el('section', { class: 'add-method' }, el('h3', {}, 'Where are you?'), where.node),
      el('section', { class: 'add-method' }, el('h3', {}, 'Log a drink or food'), panel.node),
    ],
    onClose: () => { where.destroy(); panel.destroy(); },
  });
}
