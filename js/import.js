// import.js: Trip-tab imports (section 2/6). Copy a city's seed list into the
// trip (looking up pins that have none), or add many places from a CSV file.
// Imports can take a minute (one Google look-up per place), so they get a long timeout.

import { api } from './api.js';
import { el, toast, withBusy, field } from './ui.js';
import { state, reloadPlaces, setTrip } from './store.js';

const IMPORT_TIMEOUT_MS = 240000;
let seedCities = null; // loaded once

function resultBox(res) {
  const lines = [
    `✓ Added ${res.added} place${res.added === 1 ? '' : 's'}.`,
    res.geocoded ? `📍 ${res.geocoded} pin${res.geocoded === 1 ? '' : 's'} looked up: please check ${res.geocoded === 1 ? 'it' : 'them'} (list below).` : '',
    res.unmatched.length ? `⚠ ${res.unmatched.length} not found on the map: set ${res.unmatched.length === 1 ? 'its pin' : 'their pins'} by hand: ${res.unmatched.join(', ')}.` : '',
    res.venueSet ? `🏟 Trip venue set to ${res.venueSet}.` : '',
    res.note || '',
  ].filter(Boolean);
  return el('div', { class: 'import-result', role: 'status' },
    lines.map((l) => el('p', {}, l)),
    res.skipped.length ? el('details', {}, el('summary', {}, `${res.skipped.length} skipped`),
      el('ul', { class: 'plain-list small' }, res.skipped.map((s) => el('li', {}, `${s.name}: ${s.reason}`)))) : null);
}

async function afterImport(res) {
  await reloadPlaces();
  if (res.venueSet) setTrip(await api('getTrip', { tripId: state.trip.tripId }));
}

export function importCard() {
  const out = el('div', {});
  const citySelect = el('select', { 'aria-label': 'Seed list' }, el('option', { value: '' }, 'Loading…'));
  const seedBtn = el('button', { class: 'btn', type: 'button' }, 'Import seed list');
  const fillCities = () => {
    citySelect.replaceChildren(...(seedCities.length
      ? seedCities.map((c) => el('option', { value: c.city }, `${c.city} (${c.count} places)`))
      : [el('option', { value: '' }, 'No seed lists in the Seed tab')]));
    const match = seedCities.find((c) => c.city.toLowerCase() === (state.trip?.city || '').toLowerCase());
    if (match) citySelect.value = match.city;
  };
  if (seedCities) fillCities();
  else api('getSeedCities').then((list) => { seedCities = list; fillCities(); }).catch(() => { seedCities = []; fillCities(); });

  seedBtn.addEventListener('click', () => {
    const city = citySelect.value;
    if (!city) return;
    withBusy(seedBtn, async () => {
      out.replaceChildren(el('p', { class: 'muted' }, `Importing ${city} and looking up pins… this can take a minute.`));
      const res = await api('importSeed', { tripId: state.trip.tripId, city }, { timeoutMs: IMPORT_TIMEOUT_MS });
      out.replaceChildren(resultBox(res));
      await afterImport(res);
      toast(`Imported ${res.added} from the ${city} seed list`, 'ok');
    }, () => out.replaceChildren());
  });

  const file = el('input', { type: 'file', accept: '.csv,text/csv,text/plain', 'aria-label': 'CSV file' });
  const text = el('textarea', { rows: 4, placeholder: 'Name,Category,Area,Notes\nThe Bow Bar,Whisky Bar,Old Town,Big whisky list' });
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    if (f.size > 150000) { toast('That file is too big (max about 150 KB).', 'error'); return; }
    text.value = await f.text();
  });
  const csvBtn = el('button', { class: 'btn', type: 'button' }, 'Import CSV');
  csvBtn.addEventListener('click', () => {
    if (!text.value.trim()) return toast('Choose a CSV file or paste the rows first.', 'error');
    withBusy(csvBtn, async () => {
      out.replaceChildren(el('p', { class: 'muted' }, 'Importing… places without coordinates are looked up, so this can take a minute.'));
      const res = await api('importCsv', { tripId: state.trip.tripId, csvText: text.value }, { timeoutMs: IMPORT_TIMEOUT_MS });
      out.replaceChildren(resultBox(res));
      await afterImport(res);
      if (res.added) text.value = '';
      toast(`Imported ${res.added} from CSV`, 'ok');
    }, () => out.replaceChildren());
  });

  return el('section', { class: 'card stack-sm' },
    el('h2', {}, 'Import places'),
    el('p', { class: 'muted small' }, 'Places already in the trip (same name) are skipped, so importing twice is safe.'),
    field('Seed list (from the Seed tab)', citySelect), seedBtn,
    el('h3', { class: 'section-title' }, 'From a CSV file'),
    el('p', { class: 'muted small' }, 'First row = column names. Name and Category are required; also understood: Area, Address, Lat, Lng, Google Maps link, Local tags, Match-day tags, Hours note, Notes. Categories: Pub, Restaurant, Grab&Go, Cocktails, Whisky Bar, Tasting, Sight, Anchor.'),
    file, text, csvBtn, out);
}
