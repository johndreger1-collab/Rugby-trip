// trip-screen.js: trip details, members, switching and creating trips, sign out.
// Phase 4 adds the drink tally and mood. (Kickoff countdown, imports and Settings arrive in Phase 6.)

import { api } from './api.js';
import { el, toast, withBusy, field } from './ui.js';
import { state, on, loadTrips, selectTrip } from './store.js';
import { tallyPanel } from './checkin.js';

export function initTripScreen(root, { onSignOut }) {
  const body = el('div', { class: 'stack' });
  root.append(body);

  function detailsCard() {
    const t = state.trip;
    if (!t) {
      return el('section', { class: 'card' }, el('h2', {}, 'No trip yet'),
        el('p', { class: 'muted' }, 'Create your first trip below. You become its owner and can add your mate.'));
    }
    const rows = [
      ['City', t.city], ['Dates', [t.startDate, t.endDate].filter(Boolean).join(' to ')], ['Fixture', t.fixture],
      ['Kickoff', t.kickoffIso ? new Date(t.kickoffIso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : ''],
      ['Venue', t.venueName], ['Lodging', t.lodgingName],
    ].filter((r) => r[1]);
    return el('section', { class: 'card' },
      el('h2', {}, `${t.city}${t.fixture ? `: ${t.fixture}` : ''}`),
      el('dl', { class: 'facts' }, rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
      el('p', { class: 'muted small' }, `You are the ${t.myRole === 'Owner' ? 'owner' : 'a member'} of this trip.`));
  }

  function membersCard() {
    const t = state.trip;
    if (!t) return null;
    const email = el('input', { type: 'email', inputmode: 'email', autocomplete: 'off', placeholder: 'mate@gmail.com' });
    const name = el('input', { type: 'text', autocomplete: 'off', maxlength: 60, placeholder: 'First name' });
    const addBtn = el('button', { class: 'btn', type: 'submit' }, 'Add member');
    const form = t.myRole === 'Owner' ? el('form', {
      class: 'stack-sm',
      onsubmit: (e) => {
        e.preventDefault();
        if (!email.value.trim()) return toast('Enter their Google email.', 'error');
        withBusy(addBtn, async () => {
          t.members = await api('addMember', { tripId: t.tripId, email: email.value.trim(), displayName: name.value.trim() });
          toast(`${email.value.trim()} added. They can sign in now.`, 'ok', 6000);
          render();
        });
      },
    }, field('Their Google email', email), field('Their name', name), addBtn) : null;
    return el('section', { class: 'card' }, el('h2', {}, 'Members'),
      el('ul', { class: 'plain-list' }, t.members.map((m) => el('li', {}, el('strong', {}, m.displayName), ` · ${m.email}${m.role === 'Owner' ? ' · owner' : ''}`))),
      form,
      form ? el('p', { class: 'muted small' }, 'They also need to be a test user in Google Cloud (Google Auth Platform → Audience) to sign in.') : null);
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

  let panel = null;
  function tallyCard() {
    if (!state.trip) return null;
    panel?.destroy();
    panel = tallyPanel();
    return el('section', { class: 'card' }, el('h2', {}, 'Drinks, food and mood'), panel.node);
  }

  function render() {
    body.replaceChildren(...[detailsCard(), tallyCard(), membersCard(), switchCard(), newTripCard(), accountCard()].filter(Boolean));
  }

  on('trip', render);
  on('trips', render);
  render();
}
