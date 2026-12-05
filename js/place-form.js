// place-form.js: adding a place (three ways), editing its details, and moving its pin.
//
//  1. Type a name or address -> geocodePlace -> pick a match -> confirm/drag the pin
//  2. Drop a pin             -> tap the main map -> confirm/drag the pin
//  3. Paste a Google Maps link -> resolveMapsLink -> confirm/drag the pin
// Every method ends on the same details form, which saves with CoordConfirmed=TRUE:
// the person has looked at the pin. Moving the pin makes CoordSource "Manual".

import { api } from './api.js';
import { el, toast, withBusy, openSheet, chipGroup, field } from './ui.js';
import { state, setting, upsertPlace, CATEGORY_LABELS, ALL_CATEGORIES, hasCoords, cityName, placeById } from './store.js';
import { placeUrl, openExternal, nearbySearchUrl } from './links.js';
import { createPickerMap } from './map.js';

const tagLabel = (t) => t.replace(/_/g, ' ');

// ---------------------------------------------------------------- add: choose a method

/** Entry point for the + Add place button. mainMap is the map-screen controller (for drop-a-pin). */
export function openAddPlace({ mainMap, onDropPinStart }) {
  let sheet;

  const searchInput = el('input', { type: 'search', enterkeyhint: 'search', autocomplete: 'off', placeholder: 'e.g. The Bow Bar, or 80 Victoria St' });
  const results = el('div', { class: 'stack-sm', 'aria-live': 'polite' });
  const searchBtn = el('button', { class: 'btn', type: 'submit' }, 'Search');
  const searchForm = el('form', { class: 'stack-sm', onsubmit: (e) => { e.preventDefault(); runSearch(); } },
    field('Name or address', searchInput, cityName() ? `We search near ${cityName()}.` : null), searchBtn, results);

  async function runSearch() {
    const q = searchInput.value.trim();
    if (!q) return toast('Type a name or address first.', 'error');
    await withBusy(searchBtn, async () => {
      const res = await api('geocodePlace', { tripId: state.trip.tripId, query: q });
      if (!res.candidates.length) {
        results.replaceChildren(el('p', { class: 'muted' }, 'No match. Add the street name, or use "Drop a pin" instead.'));
        return;
      }
      results.replaceChildren(
        el('p', { class: 'muted' }, 'Pick the right one. You can drag the pin next.'),
        ...res.candidates.map((c) => el('button', {
          type: 'button', class: 'list-btn',
          onclick: () => {
            sheet.close();
            openPlaceDetails({ mode: 'add', initial: { name: q, address: c.formattedAddress, lat: c.lat, lng: c.lng, coordSource: 'Geocoded', locationNote: c.matchNote } });
          },
        }, el('strong', {}, c.formattedAddress), el('span', { class: 'muted' }, c.matchNote))),
      );
    });
  }

  const linkInput = el('input', { type: 'url', inputmode: 'url', autocomplete: 'off', placeholder: 'https://maps.app.goo.gl/…' });
  const linkBtn = el('button', { class: 'btn', type: 'submit' }, 'Use this link');
  const linkForm = el('form', { class: 'stack-sm', onsubmit: (e) => { e.preventDefault(); runLink(); } },
    field('Google Maps link', linkInput, 'In Google Maps: open the place → Share → Copy link.'), linkBtn);

  async function runLink() {
    const url = linkInput.value.trim();
    if (!url) return toast('Paste a link first.', 'error');
    await withBusy(linkBtn, async () => {
      const r = await api('resolveMapsLink', { url });
      sheet.close();
      openPlaceDetails({ mode: 'add', initial: { name: r.name, lat: r.lat, lng: r.lng, coordSource: 'Link', googleMapsUrl: r.pastedUrl || r.resolvedUrl, locationNote: `From the link (${r.precision})` } });
    });
  }

  const dropBtn = el('button', {
    class: 'btn btn--quiet', type: 'button',
    onclick: () => {
      sheet.close();
      onDropPinStart?.();
      mainMap.pickPoint((point) => {
        document.body.classList.remove('is-picking');
        openPlaceDetails({ mode: 'add', initial: { lat: point.lat, lng: point.lng, coordSource: 'Manual', locationNote: 'Dropped by hand' } });
      });
      document.body.classList.add('is-picking');
    },
  }, '📍 Drop a pin on the map');

  sheet = openSheet({
    title: 'Add a place',
    tall: true,
    content: [
      el('section', { class: 'add-method' }, el('h3', {}, '1. Search by name or address'), searchForm),
      el('section', { class: 'add-method' }, el('h3', {}, '2. Tap the map'), el('p', { class: 'muted' }, 'Close this and tap where the place is.'), dropBtn),
      el('section', { class: 'add-method' }, el('h3', {}, '3. Paste a Google Maps link'), findNearby(mainMap), linkForm),
    ],
  });
  setTimeout(() => searchInput.focus(), 250);
}

// v1.1 "Search nearby in Google Maps": open Google's own search around you (or the
// map's centre), find somewhere good, then Share -> Copy link and paste it below.
const NEARBY_SEARCHES = [
  ['pubs', '🍺 Pubs'], ['whisky bar', '🥃 Whisky bars'], ['cocktail bar', '🍸 Cocktail bars'], ['restaurants', '🍽 Restaurants'],
  ['fish and chips', '🐟 Fish & chips'], ['takeaway food', '🥡 Takeaway'], ['cafe', '☕ Cafés'], ['sports bar', '📺 Sports bars'],
];

function findNearby(mainMap) {
  const where = () => state.myPos || mainMap?.center() || null;
  return el('div', { class: 'stack-sm find-nearby' },
    el('p', { class: 'muted small' }, `Not sure what's around? Search Google Maps near ${state.myPos ? 'you' : 'the middle of the map'}, open a place you like, tap Share → Copy link, then paste it below.`),
    el('div', { class: 'chips chips--wrap' }, NEARBY_SEARCHES.map(([term, label]) => el('button', {
      type: 'button', class: 'chip-btn',
      onclick: () => { const p = where(); if (p) openExternal(nearbySearchUrl(term, p)); else toast('Finding your location…', 'info'); },
    }, label))));
}

/** Cancel drop-a-pin mode (the banner's Cancel button). */
export function cancelDropPin(mainMap) {
  mainMap.pickPoint(null);
  document.body.classList.remove('is-picking');
}

// ---------------------------------------------------------------- details form (add + edit)

/**
 * mode 'add': initial = { name?, address?, lat, lng, coordSource, googleMapsUrl?, locationNote? }
 * mode 'edit': place = the place being edited (location is changed with "Move pin" instead)
 */
export function openPlaceDetails({ mode, place = null, initial = {}, onSaved }) {
  const src = mode === 'edit' ? place : initial;
  const localOptions = setting('LocalTagOptions', []);
  const matchOptions = setting('MatchDayTagOptions', []);

  const name = el('input', { type: 'text', required: true, maxlength: 120, autocomplete: 'off', value: src.name || '' });
  const area = el('input', { type: 'text', maxlength: 60, autocomplete: 'off', value: src.area || '', placeholder: 'e.g. Old Town' });
  const address = el('input', { type: 'text', maxlength: 200, autocomplete: 'off', value: src.address || '' });
  const hours = el('input', { type: 'text', maxlength: 200, autocomplete: 'off', value: src.hoursNote || '', placeholder: 'e.g. Kitchen closes at 8' });
  const notes = el('textarea', { rows: 3, maxlength: 1000 });
  notes.value = src.notes || '';
  const mapsUrl = el('input', { type: 'url', inputmode: 'url', maxlength: 1000, autocomplete: 'off', value: src.googleMapsUrl || '', placeholder: 'Optional' });

  const category = new Set([src.category || 'Pub']);
  const localTags = new Set(src.localTags || []);
  const matchTags = new Set(src.matchDayTags || []);
  // Keep any tag already on the place even if it was removed from Settings.
  const opts = (list, chosen) => [...new Set([...list, ...chosen])].map((t) => ({ value: t, label: tagLabel(t) }));

  // Location (add only): a small map with a draggable pin.
  let picker = null;
  let moved = false;
  const pickerEl = el('div', { class: 'picker-map', role: 'region', 'aria-label': 'Drag the pin to the right spot' });
  const locationSection = mode === 'add' ? el('section', { class: 'stack-sm' },
    el('h3', {}, 'Location'),
    el('p', { class: 'muted' }, `Drag the pin onto the entrance, or tap the map. ${src.locationNote ? `(${src.locationNote})` : ''}`),
    pickerEl) : null;

  const saveBtn = el('button', { class: 'btn btn--wide', type: 'submit' }, mode === 'add' ? 'Save place' : 'Save changes');
  const form = el('form', { class: 'stack', novalidate: true, onsubmit: (e) => { e.preventDefault(); submit(); } },
    field('Name', name),
    el('div', { class: 'field' }, el('span', { class: 'field__label' }, 'Category'),
      chipGroup({ label: 'Category', multi: false, selected: category, options: ALL_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })) })),
    locationSection,
    field('Area', area),
    field('Address', address),
    el('div', { class: 'field' }, el('span', { class: 'field__label' }, 'Local tags'),
      chipGroup({ label: 'Local tags', selected: localTags, options: opts(localOptions, localTags) })),
    el('div', { class: 'field' }, el('span', { class: 'field__label' }, 'Match-day tags'),
      chipGroup({ label: 'Match-day tags', selected: matchTags, options: opts(matchOptions, matchTags) })),
    field('Hours note', hours, 'Oddities only: live opening hours are in Google Maps.'),
    field('Notes', notes),
    field('Google Maps link', mapsUrl),
    el('div', { class: 'sheet__actions' }, saveBtn),
  );

  const sheet = openSheet({
    title: mode === 'add' ? 'New place' : `Edit ${place.name}`,
    tall: true,
    content: form,
    onClose: () => picker?.destroy(),
  });

  if (mode === 'add') {
    picker = createPickerMap(pickerEl, { lat: src.lat, lng: src.lng }, { onMove: () => { moved = true; } });
    if (!name.value) setTimeout(() => name.focus(), 300);
  }

  async function submit() {
    if (!name.value.trim()) { name.focus(); return toast('Give the place a name.', 'error'); }
    const fields = {
      name: name.value.trim(), category: [...category][0], area: area.value.trim(), address: address.value.trim(),
      localTags: [...localTags], matchDayTags: [...matchTags], hoursNote: hours.value.trim(), notes: notes.value.trim(),
      googleMapsUrl: mapsUrl.value.trim(),
    };
    await withBusy(saveBtn, async () => {
      let saved;
      if (mode === 'add') {
        const pt = picker.getPoint();
        saved = await api('savePlace', {
          tripId: state.trip.tripId, ...fields, lat: pt.lat, lng: pt.lng,
          coordSource: moved ? 'Manual' : src.coordSource, coordConfirmed: true,
        });
      } else {
        saved = await saveEdit(place, fields);
        if (!saved) return;
      }
      const merged = upsertPlace(saved);
      sheet.close();
      toast(mode === 'add' ? `${merged.name} added` : 'Saved', 'ok');
      onSaved?.(merged);
    });
  }
}

/** updatePlace with the stale-edit guard. On STALE, load the latest copy and tell the user. */
async function saveEdit(place, fields) {
  try {
    return await api('updatePlace', { placeId: place.placeId, expectedUpdatedAt: place.updatedAt, ...fields });
  } catch (err) {
    if (err.code === 'STALE' && err.extra?.latest) {
      upsertPlace(err.extra.latest);
      toast('Your mate changed this place a moment ago. Their version is loaded; make your change again.', 'error', 8000);
      return null;
    }
    throw err;
  }
}

// ---------------------------------------------------------------- move pin

/**
 * Confirm or move a place's pin. Places without coordinates start at the map centre.
 * sequence: placeIds to check one after another (e.g. "Pins to check"). Then the
 * sheet stays open: "Confirm & next" saves in the background and jumps straight
 * to the next place on the same map; "Skip" moves on without saving.
 */
export function openMovePin(place, { fallbackCenter, onSaved, sequence } = {}) {
  const seq = Array.isArray(sequence) && sequence.length > 1 && sequence.includes(place.placeId) ? sequence : null;
  let current = place;
  let moved = false;
  let pending = 0;   // background saves still running
  let saved = 0;
  const start = hasCoords(place) ? place : (fallbackCenter || { lat: state.myPos?.lat ?? 55.9533, lng: state.myPos?.lng ?? -3.1883 });
  const pickerEl = el('div', { class: 'picker-map picker-map--tall', role: 'region', 'aria-label': 'Drag the pin to the right spot' });
  const info = el('div', { class: 'stack-sm' });
  const saveBtn = el('button', { class: 'btn btn--wide', type: 'button' });
  const skipBtn = seq ? el('button', { class: 'btn btn--quiet', type: 'button', onclick: () => advance() }, 'Skip ›') : null;
  const viewBtn = el('button', { class: 'btn btn--quiet', type: 'button', onclick: () => openExternal(placeUrl({ name: current.name, area: current.area, city: cityName(), googleMapsUrl: current.googleMapsUrl })) }, 'View in Google Maps');

  const nextOf = (p) => {
    if (!seq) return null;
    for (let i = seq.indexOf(p.placeId) + 1; i < seq.length; i++) { const n = placeById(seq[i]); if (n) return n; }
    return null;
  };

  function drawInfo() {
    const p = current;
    const next = nextOf(p);
    sheet?.setTitle(seq ? `${seq.indexOf(p.placeId) + 1}/${seq.length} · ${p.name}` : `Pin for ${p.name}`);
    saveBtn.textContent = next ? '✓ Confirm & next ›' : 'Confirm this location';
    // Kept to one or two short lines so the map and buttons fit on a phone screen.
    info.replaceChildren(
      el('p', { class: 'muted small pin-info' }, [CATEGORY_LABELS[p.category], p.area].filter(Boolean).join(' · '),
        ' · ', hasCoords(p) ? 'drag the pin onto the entrance, then confirm' : el('strong', {}, 'no location yet: move the pin to it')));
  }

  const sheet = openSheet({
    title: '',
    tall: true,
    content: [info, pickerEl, el('div', { class: 'sheet__actions sheet__actions--pin stack-sm' }, saveBtn, el('div', { class: 'actions' }, skipBtn, viewBtn))],
    onClose: () => picker.destroy(),
  });
  const picker = createPickerMap(pickerEl, start, { onMove: () => { moved = true; } });
  drawInfo();

  /** Show the next place (or finish). The pin starts where it was if the place has none. */
  function advance() {
    const next = nextOf(current);
    if (!next) { finish(); return; }
    current = next;
    moved = false;
    if (hasCoords(next)) picker.setPoint(next);
    drawInfo();
  }

  function finish() {
    sheet.close();
    if (seq) toast(pending ? `Done. ${saved} confirmed; still saving ${pending}…` : `Done. ${saved} pin${saved === 1 ? '' : 's'} confirmed.`, 'ok');
  }

  async function save(p, changes) {
    pending++;
    try {
      const res = await saveEdit(p, changes);
      if (res) { upsertPlace(res); saved++; }
      return res;
    } catch (err) {
      toast(`Pin for ${p.name} not saved: ${err.message}`, 'error', 7000);
      return null;
    } finally {
      pending--;
    }
  }

  saveBtn.addEventListener('click', () => {
    const p = current;
    const pt = picker.getPoint();
    const changes = { lat: pt.lat, lng: pt.lng, coordConfirmed: true };
    if (moved || !hasCoords(p)) changes.coordSource = 'Manual';
    if (seq && nextOf(p)) {
      // Run-through: save in the background and move straight on.
      save(p, changes);
      advance();
      return;
    }
    withBusy(saveBtn, async () => {
      const res = await save(p, changes);
      if (!res) return;
      sheet.close();
      toast(seq ? `Done. ${saved} pin${saved === 1 ? '' : 's'} confirmed.` : 'Location confirmed', 'ok');
      onSaved?.(placeById(res.placeId) || res);
    });
  });
}
