// pacing.js: v1.1 pacing nudges (section 9). Suggestions only: they never block
// or hide anything. Off unless an app owner turns on PacingEnabled in Settings.
//
//   mood "Time to eat"                       -> food, nearest well-rated first, or water and a snack
//   mood "Winding down", or after WindDownHour -> whisky bars close by, and Get Me Home
//   PacingFoodNudgeDrinks drinks since food, or mood "Feeling it" -> gentle "Food stop?"
//
// The rhythm warning on the Route tab (3+ drink stops in a row) is separate and always on.

import { el, toast } from './ui.js';
import {
  state, on, me, setting, activeCheckIns, moodOf, DRINK_TYPES, distanceMeters, displayedScore, hasCoords,
  setCategoryFilter, walkLabel, CATEGORY_LABELS, emit,
} from './store.js';

const FOOD = ['Restaurant', 'Grab_and_Go'];
const SNOOZE_MS = 45 * 60 * 1000;
const SESSION_MS = 12 * 3600 * 1000;
const snoozed = {}; // kind -> time the "Not now" ends (each nudge snoozes separately)

/** Drinks I've logged since my last food (within the last 12 hours). */
function drinksSinceFood() {
  const cutoff = new Date(Date.now() - SESSION_MS).toISOString();
  const mine = activeCheckIns().filter((c) => c.email.toLowerCase() === me() && c.timestamp >= cutoff);
  const lastFood = mine.filter((c) => c.type === 'FOOD').pop();
  return mine.filter((c) => DRINK_TYPES.includes(c.type) && (!lastFood || c.timestamp > lastFood.timestamp)).length;
}

/**
 * The nudges that apply now, most important first:
 *   eat       mood "Time to eat"
 *   food      PacingFoodNudgeDrinks drinks since food (beats winding down: eat first)
 *   winddown  mood "Winding down", or after PacingWindDownHour
 *   food      mood "Feeling it"
 */
function applicable() {
  const mood = moodOf(me());
  const hour = new Date().getHours();
  const windDown = setting('PacingWindDownHour', 21);
  const drinks = drinksSinceFood();
  const limit = setting('PacingFoodNudgeDrinks', 4);
  const kinds = [];
  if (mood === 'Time to eat') kinds.push('eat');
  if (drinks >= limit) kinds.push('food');
  if (mood === 'Winding down' || hour >= windDown || hour < 5) kinds.push('winddown');
  if (mood === 'Feeling it') kinds.push('food');
  return { kinds: [...new Set(kinds)], drinks, limit, mood, hour, windDown };
}

/** For the Trip tab: whether nudges are on, and how close the next one is. */
export function pacingStatus() {
  if (!setting('PacingEnabled', false)) return { on: false, text: 'Pacing nudges are off. An app owner can turn them on in ⚙ Settings → Pacing nudges.' };
  const a = applicable();
  const live = a.kinds.find((k) => !(snoozed[k] > Date.now()));
  const snoozedKinds = a.kinds.filter((k) => snoozed[k] > Date.now());
  const parts = [`${a.drinks} drink${a.drinks === 1 ? '' : 's'} since you last ate; "Food stop?" at ${a.limit}`];
  if (live) parts.push(`showing now: ${{ eat: 'time to eat', food: 'food stop', winddown: 'winding down' }[live]}`);
  if (snoozedKinds.length) parts.push(`snoozed: ${snoozedKinds.join(', ')}`);
  return { on: true, text: `Pacing nudges on · ${parts.join(' · ')}.` };
}

/** Which nudge (if any) to show right now: { kind, text, suggestions } or null. */
export function currentNudge() {
  if (!setting('PacingEnabled', false) || !state.trip || !state.me) return null;
  const { kinds, drinks, limit } = applicable();
  const kind = kinds.find((k) => !(snoozed[k] > Date.now()));
  if (!kind) return null;

  const open = state.places.filter((p) => p.status !== 'Skipped' && hasCoords(p));
  const near = (list, n) => list.sort((a, b) => (distanceMeters(a) ?? Infinity) - (distanceMeters(b) ?? Infinity)).slice(0, n);
  // "Nearest well-rated first": places rated 60+ (or not rated yet) before poorly rated ones.
  const wellRated = (p) => { const s = displayedScore(p); return s === null || s >= setting('ScoreAmber', 60); };

  if (kind === 'eat' || kind === 'food') {
    const food = open.filter((p) => FOOD.includes(p.category));
    const suggestions = [...near(food.filter(wellRated), 3), ...near(food.filter((p) => !wellRated(p)), 3)].slice(0, 3);
    const text = kind === 'eat'
      ? 'Time to eat. Nearest well-rated food below, or at least grab water and a snack. 💧'
      : `${drinks >= limit ? `${drinks} drinks since you last ate. ` : ''}Food stop? 🍔 Water helps too.`;
    return { kind, text, suggestions };
  }
  const whisky = open.filter((p) => p.category === 'Whisky_Bar');
  return { kind, text: 'Winding down: a dram close by, or head home. 🥃🏠', suggestions: near(whisky, 2) };
}

/**
 * The nudge banner for the Map and List. onOpen(place) opens a place card;
 * onHome() opens Get Me Home. Keeps itself up to date.
 */
export function pacingBanner({ onOpen, onHome }) {
  const node = el('div', { class: 'pacing', role: 'status', hidden: true });
  const render = () => {
    const n = currentNudge();
    node.hidden = !n;
    if (!n) return;
    node.className = `pacing pacing--${n.kind}`;
    node.replaceChildren(
      el('p', { class: 'pacing__text' }, n.text),
      n.suggestions.length ? el('div', { class: 'pacing__places' }, n.suggestions.map((p) => el('button', { class: 'pacing__place', onclick: () => onOpen?.(p) },
        el('strong', {}, p.name), el('span', {}, [CATEGORY_LABELS[p.category], walkLabel(p)].filter(Boolean).join(' · '))))) : null,
      el('div', { class: 'pacing__actions' },
        n.kind !== 'winddown' ? el('button', { class: 'btn btn--small', onclick: () => setCategoryFilter(new Set(FOOD)) }, 'Show all food') : null,
        n.kind === 'winddown' ? el('button', { class: 'btn btn--small', onclick: () => onHome?.() }, '🏠 Get me home') : null,
        el('button', { class: 'btn btn--small btn--quiet', onclick: () => { snoozed[n.kind] = Date.now() + SNOOZE_MS; emit('pacing'); } }, 'Not now')));
  };
  ['checkins', 'places', 'settings', 'position', 'trip', 'pacing'].forEach((e) => on(e, render));
  setInterval(render, 60000);
  render();
  return node;
}

// Mood "Time to eat" pre-selects the food filter once (section 9), with a way back.
// undefined = not looked yet (so the mood already set when the app opens is not a "change");
// null is a real value: no mood picked yet.
let lastMood;
on('trip', () => { lastMood = undefined; });
on('checkins', () => {
  if (!state.me) return;
  const mood = moodOf(me());
  if (mood === lastMood) return;
  const changed = lastMood !== undefined;
  lastMood = mood;
  if (changed && mood === 'Time to eat' && setting('PacingEnabled', false)) {
    const before = new Set(state.filters.categories);
    setCategoryFilter(new Set(FOOD));
    // After the check-in's own "Mood: …" message, which would otherwise replace this one.
    setTimeout(() => toast('Time to eat: showing food places.', 'ok', 7000, { label: 'Show all', onClick: () => setCategoryFilter(before) }), 0);
  }
});
