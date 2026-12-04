// trip-edit.js: the trip owner edits trip details (fixture, dates, kickoff,
// venue and lodging, with their locations). Locations are picked by searching
// an address, using the phone's location, or dragging a pin.

import { api } from './api.js';
import { el, toast, withBusy, openSheet, field } from './ui.js';
import { state, setTrip, venuePoint } from './store.js';
import { createPickerMap } from './map.js';
import { CONFIG } from './config.js';

/** ISO -> "2026-12-06T14:30" in the phone's own time zone, for <input type="datetime-local">. */
function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Pick a location. Resolves { lat, lng, address? } or null if cancelled.
 * start: { lat, lng } to begin at (else the phone's location, else the map default).
 */
export function openLocationPicker({ title, start, query = '' }) {
  return new Promise((resolve) => {
    let picked = false;
    const begin = start || state.myPos || venuePoint() || { lat: CONFIG.MAP_CENTER[0], lng: CONFIG.MAP_CENTER[1] };
    const search = el('input', { type: 'search', autocomplete: 'off', placeholder: 'Address or name, e.g. 10 Princes St', value: query });
    const results = el('div', { class: 'stack-sm' });
    const searchBtn = el('button', { class: 'btn', type: 'submit' }, 'Search');
    const mapEl = el('div', { class: 'picker-map', role: 'region', 'aria-label': 'Drag the pin to the right spot' });
    let address = '';
    const confirmBtn = el('button', { class: 'btn btn--wide', type: 'button' }, 'Use this location');
    const sheet = openSheet({
      title, tall: true,
      content: el('div', { class: 'stack' },
        el('form', { class: 'stack-sm', onsubmit: (e) => { e.preventDefault(); runSearch(); } }, field('Search', search), searchBtn, results),
        el('button', { class: 'btn btn--quiet', type: 'button', onclick: () => { if (state.myPos) { picker.setPoint(state.myPos); address = ''; } else toast(state.locationError || 'Location not found yet.', 'error'); } }, '📍 Use where I am now'),
        el('p', { class: 'muted small' }, 'Drag the pin onto the right spot, or tap the map.'),
        mapEl,
        el('div', { class: 'sheet__actions' }, confirmBtn)),
      onClose: () => { picker.destroy(); if (!picked) resolve(null); },
    });
    const picker = createPickerMap(mapEl, begin, { onMove: () => { address = ''; } });
    confirmBtn.addEventListener('click', () => { picked = true; const pt = picker.getPoint(); sheet.close(); resolve({ ...pt, address }); });

    async function runSearch() {
      const q = search.value.trim();
      if (!q) return;
      await withBusy(searchBtn, async () => {
        const res = await api('geocodePlace', { tripId: state.trip.tripId, query: q });
        results.replaceChildren(...(res.candidates.length ? res.candidates.map((c) => el('button', {
          type: 'button', class: 'list-btn',
          onclick: () => { picker.setPoint(c); address = c.formattedAddress; results.replaceChildren(el('p', { class: 'muted small' }, `✓ ${c.formattedAddress}`)); },
        }, el('strong', {}, c.formattedAddress), el('span', { class: 'muted' }, c.matchNote))) : [el('p', { class: 'muted' }, 'No match. Try the street name, or drag the pin.')]));
      });
    }
  });
}

/** The owner's "Edit trip" form. focus: 'lodging' scrolls to and opens the lodging location. */
export function openTripEditor({ focus } = {}) {
  const t = state.trip;
  const city = el('input', { type: 'text', maxlength: 80, value: t.city || '' });
  const fixture = el('input', { type: 'text', maxlength: 120, value: t.fixture || '', placeholder: 'e.g. Scotland v Ireland' });
  const start = el('input', { type: 'date', value: t.startDate || '' });
  const end = el('input', { type: 'date', value: t.endDate || '' });
  const kickoff = el('input', { type: 'datetime-local', value: toLocalInput(t.kickoffIso) });
  const venueName = el('input', { type: 'text', maxlength: 120, value: t.venueName || '', placeholder: 'e.g. Murrayfield Stadium' });
  const lodgingName = el('input', { type: 'text', maxlength: 120, value: t.lodgingName || '', placeholder: 'e.g. Hotel name or address' });
  const loc = {
    venue: t.venueLat !== null && t.venueLat !== undefined ? { lat: t.venueLat, lng: t.venueLng } : null,
    lodging: t.lodgingLat !== null && t.lodgingLat !== undefined ? { lat: t.lodgingLat, lng: t.lodgingLng } : null,
  };
  const changed = { venue: false, lodging: false };

  const locRow = (key, nameInput, label) => {
    const status = el('span', { class: 'muted small' });
    const draw = () => { status.textContent = loc[key] ? `📍 ${loc[key].lat.toFixed(4)}, ${loc[key].lng.toFixed(4)}` : 'No location yet'; };
    draw();
    const btn = el('button', {
      class: 'btn btn--quiet', type: 'button',
      onclick: async () => {
        const p = await openLocationPicker({ title: `${label} location`, start: loc[key], query: nameInput.value.trim() });
        if (p) { loc[key] = { lat: p.lat, lng: p.lng }; changed[key] = true; draw(); if (!nameInput.value.trim() && p.address) nameInput.value = p.address.split(',')[0]; }
      },
    }, loc[key] ? 'Move location' : 'Set location');
    return { node: el('div', { class: 'loc-row' }, status, btn), open: () => btn.click() };
  };
  const venueLoc = locRow('venue', venueName, 'Venue');
  const lodgingLoc = locRow('lodging', lodgingName, 'Lodging');

  const saveBtn = el('button', { class: 'btn btn--wide', type: 'submit' }, 'Save trip');
  const lodgingField = el('div', { class: 'stack-sm' }, field('Lodging (for Get Me Home)', lodgingName), lodgingLoc.node);
  const form = el('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); save(); } },
    field('City', city), field('Fixture', fixture),
    el('div', { class: 'two-col' }, field('Start', start), field('End', end)),
    field('Kickoff (your phone\'s time zone)', kickoff, 'Turns on match-day mode around kickoff.'),
    el('div', { class: 'stack-sm' }, field('Venue', venueName), venueLoc.node),
    lodgingField,
    el('div', { class: 'sheet__actions' }, saveBtn));
  const sheet = openSheet({ title: 'Edit trip', tall: true, content: form });
  if (focus === 'lodging') setTimeout(() => { lodgingField.scrollIntoView({ block: 'center' }); if (!loc.lodging) lodgingLoc.open(); }, 300);

  async function save() {
    if (!city.value.trim()) return toast('The trip needs a city.', 'error');
    const payload = {
      tripId: t.tripId, city: city.value.trim(), fixture: fixture.value.trim(), startDate: start.value, endDate: end.value,
      kickoffIso: kickoff.value ? new Date(kickoff.value).toISOString() : '', venueName: venueName.value.trim(), lodgingName: lodgingName.value.trim(),
    };
    if (changed.venue) Object.assign(payload, { venueLat: loc.venue.lat, venueLng: loc.venue.lng });
    if (changed.lodging) Object.assign(payload, { lodgingLat: loc.lodging.lat, lodgingLng: loc.lodging.lng });
    await withBusy(saveBtn, async () => {
      const saved = await api('updateTrip', payload);
      setTrip(saved);
      sheet.close();
      toast('Trip saved', 'ok');
    });
  }
}
