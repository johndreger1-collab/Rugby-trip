// trip-screen.js: the Trip tab (section 7). Trip details with a kickoff
// countdown (owner can edit, incl. venue and lodging), drinks/food/mood,
// places whose pins need checking, imports, members, display options
// (colour-blind palette, match-day preview), Settings, switch/new trip, sign out.

import { api } from './api.js';
import { el, toast, withBusy, field, chipGroup } from './ui.js';
import {
  state, on, loadTrips, selectTrip, hasCoords, setTrip, matchDay, formatDuration, setPalette, setMatchPreview,
  thresholds, CATEGORY_LABELS,
} from './store.js';
import { tallyPanel } from './checkin.js';
import { openTripEditor } from './trip-edit.js';
import { openMovePin } from './place-form.js';
import { importCard } from './import.js';
import { openSettings } from './settings-screen.js';
import { openRecap } from './recap.js';

export function initTripScreen(root, { onSignOut }) {
  const body = el('div', { class: 'stack' });
  root.append(body);

  // ---------- details + kickoff countdown ----------
  const details = el('section', { class: 'card' });
  function drawDetails() {
    const t = state.trip;
    if (!t) {
      details.replaceChildren(el('h2', {}, 'No trip yet'),
        el('p', { class: 'muted' }, 'Create your first trip below. You become its owner and can add your mate.'));
      return;
    }
    const md = matchDay();
    const countdown = md.kickoff
      ? (md.msToKickoff > 0 ? `in ${formatDuration(md.msToKickoff)}` : `${formatDuration(md.msToKickoff)} ago`)
      : '';
    const rows = [
      ['City', t.city], ['Dates', [t.startDate, t.endDate].filter(Boolean).join(' to ')], ['Fixture', t.fixture],
      ['Kickoff', md.kickoff ? `${md.kickoff.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} (${countdown})` : ''],
      ['Venue', [t.venueName, t.venueLat !== null && t.venueLat !== undefined ? '📍' : (t.venueName ? '(no pin)' : '')].filter(Boolean).join(' ')],
      ['Lodging', [t.lodgingName, t.lodgingLat !== null && t.lodgingLat !== undefined ? '📍' : (t.lodgingName ? '(no pin)' : '')].filter(Boolean).join(' ')],
    ].filter((r) => r[1]);
    details.replaceChildren(
      el('h2', {}, `${t.city}${t.fixture ? `: ${t.fixture}` : ''}`),
      md.active ? el('p', { class: 'match-banner match-banner--inline' }, `🏉 Match day${md.preview ? ' (preview)' : ''}`) : null,
      el('dl', { class: 'facts' }, rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
      t.lodgingLat === null || t.lodgingLat === undefined ? el('p', { class: 'warn-line' }, '🏠 No lodging pin yet, so Get Me Home cannot work out the way back.') : null,
      t.myRole === 'Owner'
        ? el('button', { class: 'btn btn--quiet', onclick: () => openTripEditor() }, '✎ Edit trip (kickoff, venue, lodging)')
        : el('p', { class: 'muted small' }, 'You are a member of this trip. The owner can edit its details.'));
  }

  // ---------- places whose pins need a look ----------
  const pins = el('section', { class: 'card stack-sm' });
  let showAllPins = false;
  function drawPins() {
    const list = state.places.filter((p) => !hasCoords(p) || !p.coordConfirmed);
    pins.hidden = !state.trip || !list.length;
    if (pins.hidden) return;
    const shown = showAllPins ? list : list.slice(0, 8);
    const ids = list.map((p) => p.placeId);
    pins.replaceChildren(
      el('h2', {}, `📍 Pins to check (${list.length})`),
      el('p', { class: 'muted small' }, 'Looked-up and imported pins can be off by a street. Check each one, or set it if it has none.'),
      el('button', { class: 'btn btn--wide', onclick: () => openMovePin(list[0], { sequence: ids }) }, `▶ Check them one by one (${list.length})`),
      el('ul', { class: 'plain-list' }, shown.map((p) => el('li', { class: 'pin-check' },
        el('span', {}, el('strong', {}, p.name), el('span', { class: 'muted small' }, ` · ${CATEGORY_LABELS[p.category]}${hasCoords(p) ? '' : ' · no pin'}`)),
        el('button', { class: 'btn btn--small btn--quiet', onclick: () => openMovePin(p, { sequence: ids }) }, hasCoords(p) ? 'Check pin' : 'Set pin')))),
      list.length > shown.length ? el('button', { class: 'btn btn--quiet', onclick: () => { showAllPins = true; drawPins(); } }, `Show all ${list.length}`) : null);
  }

  // ---------- members ----------
  const members = el('section', { class: 'card' });
  function drawMembers() {
    const t = state.trip;
    members.hidden = !t;
    if (!t) return;
    const owner = t.myRole === 'Owner';
    const email = el('input', { type: 'email', inputmode: 'email', autocomplete: 'off', placeholder: 'mate@gmail.com' });
    const name = el('input', { type: 'text', autocomplete: 'off', maxlength: 60, placeholder: 'First name' });
    const addBtn = el('button', { class: 'btn', type: 'submit' }, 'Add member');
    members.replaceChildren(
      el('h2', {}, 'Members'),
      el('ul', { class: 'plain-list' }, t.members.map((m) => el('li', { class: 'member' },
        el('span', {}, el('strong', {}, m.displayName), el('span', { class: 'muted small' }, ` · ${m.email}${m.role === 'Owner' ? ' · owner' : ''}`)),
        owner && m.role !== 'Owner' ? el('button', {
          class: 'btn btn--small btn--quiet', 'aria-label': `Remove ${m.displayName}`,
          onclick: (e) => {
            if (!confirm(`Remove ${m.displayName} from this trip? Their ratings stay.`)) return;
            withBusy(e.currentTarget, async () => {
              setTrip({ tripId: t.tripId, members: await api('removeMember', { tripId: t.tripId, email: m.email }) });
              toast(`${m.displayName} removed`, 'ok');
            });
          },
        }, 'Remove') : null))),
      owner ? el('form', {
        class: 'stack-sm',
        onsubmit: (e) => {
          e.preventDefault();
          if (!email.value.trim()) return toast('Enter their Google email.', 'error');
          withBusy(addBtn, async () => {
            setTrip({ tripId: t.tripId, members: await api('addMember', { tripId: t.tripId, email: email.value.trim(), displayName: name.value.trim() }) });
            toast(`${email.value.trim()} added. They can sign in now.`, 'ok', 6000);
          });
        },
      }, field('Their Google email', email), field('Their name', name), addBtn,
      el('p', { class: 'muted small' }, 'They also need to be a test user in Google Cloud (Google Auth Platform → Audience) to sign in.')) : null);
  }

  // ---------- display (per phone) ----------
  const display = el('section', { class: 'card stack-sm' });
  function drawDisplay() {
    const t = thresholds();
    const swatch = (band, label) => el('span', { class: 'key-item' }, el('span', { class: `badge badge--${band}` }, label));
    display.replaceChildren(
      el('h2', {}, 'Display (this phone)'),
      el('div', { class: 'field' }, el('span', { class: 'field__label' }, 'Score colours'),
        chipGroup({
          label: 'Score colours', multi: false, selected: new Set([state.palette]),
          options: [{ value: 'standard', label: 'Standard' }, { value: 'cb', label: 'Colour-blind friendly' }],
          onChange: (set) => setPalette([...set][0]),
        })),
      el('div', { class: 'key-row', 'aria-label': 'Colour key' },
        swatch('unrated', '–'), swatch('red', `0–${t.red - 1}`), swatch('amber', `${t.red}–${t.amber - 1}`),
        swatch('lightgreen', `${t.amber}–${t.lightGreen - 1}`), swatch('darkgreen', `${t.lightGreen}+`)),
      el('p', { class: 'muted small' }, 'Colour-blind friendly uses orange → purple instead of red → green. Every pin also shows its number.'),
      el('label', { class: 'toggle' },
        el('input', { type: 'checkbox', checked: state.matchPreview, onchange: (e) => setMatchPreview(e.target.checked) }),
        el('span', {}, 'Preview match-day mode (to try it before the day)')));
  }

  // ---------- v1.1: recap and history ----------
  function recapCard() {
    if (!state.trip) return null;
    return el('section', { class: 'card stack-sm' }, el('h2', {}, '📜 Recap & history'),
      el('p', { class: 'muted small' }, `Best of ${state.trips.length > 1 ? 'any of your trips' : 'this trip'}: top places, awards (best Guinness, food, value…), pint prices, split decisions and the drinks tally. Share it with the group.`),
      el('button', { class: 'btn btn--quiet', onclick: openRecap }, 'Open the recap'));
  }

  // ---------- settings, switch, new trip, account ----------
  function settingsCard() {
    return el('section', { class: 'card stack-sm' }, el('h2', {}, 'Settings'),
      el('p', { class: 'muted small' }, state.me?.isAppOwner ? 'Score bands, walking speed, match-day window, tags and the rating questions.' : 'See the app settings and rating questions (only app owners can change them).'),
      el('button', { class: 'btn btn--quiet', onclick: openSettings }, '⚙ Open settings'));
  }

  function switchCard() {
    if (state.trips.length < 2) return null;
    const select = el('select', { 'aria-label': 'Trip', onchange: () => withBusy(null, async () => { await selectTrip(select.value); toast('Trip switched', 'ok'); }) },
      state.trips.map((t) => el('option', { value: t.tripId }, `${t.city}${t.fixture ? `: ${t.fixture}` : ''}${t.startDate ? ` (${t.startDate})` : ''}`)));
    select.value = state.trip?.tripId || '';
    return el('section', { class: 'card' }, el('h2', {}, 'Switch trip'), field('Current trip', select));
  }

  function newTripCard() {
    const city = el('input', { type: 'text', required: true, maxlength: 80, autocomplete: 'off', placeholder: 'e.g. Cardiff' });
    const fixture = el('input', { type: 'text', maxlength: 120, autocomplete: 'off', placeholder: 'e.g. Wales v Ireland' });
    const start = el('input', { type: 'date' });
    const end = el('input', { type: 'date' });
    const btn = el('button', { class: 'btn', type: 'submit' }, 'Create trip');
    const form = el('form', {
      class: 'stack-sm',
      onsubmit: (e) => {
        e.preventDefault();
        if (!city.value.trim()) return toast('Enter the city.', 'error');
        withBusy(btn, async () => {
          const trip = await api('createTrip', { city: city.value.trim(), fixture: fixture.value.trim(), startDate: start.value, endDate: end.value });
          await loadTrips();
          await selectTrip(trip.tripId);
          toast(`Trip to ${trip.city} created`, 'ok');
        });
      },
    }, field('City', city), field('Fixture', fixture), el('div', { class: 'two-col' }, field('Start', start), field('End', end)), btn);
    return el('details', { class: 'card', open: !state.trip }, el('summary', {}, el('h2', { class: 'inline' }, 'New trip')), form);
  }

  function accountCard() {
    return el('section', { class: 'card' }, el('h2', {}, 'Account'),
      el('p', {}, `Signed in as ${state.me?.email || ''}`),
      el('div', { class: 'actions' },
        el('button', { class: 'btn btn--quiet', onclick: onSignOut }, 'Sign out'),
        el('a', { class: 'btn btn--quiet', href: 'spike.html' }, 'Diagnostics (spike tests)')));
  }

  // ---------- assemble ----------
  // Sections that hold their own state (the tally, an import's result) are made
  // once per trip, so a background refresh never wipes what you are looking at.
  let panel = null;
  let imports = null;
  function render() {
    panel?.destroy();
    panel = state.trip ? tallyPanel() : null;
    imports = state.trip ? importCard() : null;
    showAllPins = false;
    drawDetails(); drawPins(); drawMembers(); drawDisplay();
    body.replaceChildren(...[
      details,
      panel ? el('section', { class: 'card' }, el('h2', {}, 'Drinks, food and mood'), panel.node) : null,
      pins, recapCard(), imports, members, display, settingsCard(), switchCard(), newTripCard(), accountCard(),
    ].filter(Boolean));
  }

  on('trip', render);
  on('trips', render);
  on('tripinfo', () => { drawDetails(); drawMembers(); });
  on('places', drawPins);
  on('settings', () => { drawDisplay(); drawDetails(); });
  on('filters', () => { drawDisplay(); drawDetails(); });
  setInterval(() => { if (!root.hidden) drawDetails(); }, 60000); // countdown
  render();
}
