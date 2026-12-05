// route-planner.js: the "✨ Plan a route for me" sheet on the Route tab.
// Pick a start, a finish (a loop, or on the way to the ground / lodging / a place),
// how many stops and how far to walk between them; the app builds a crawl from your
// places (route-plan.js) and shows it with arrival times. Save it as a new route,
// replace the current route's stops, or add the stops to the end.
// Everything works offline except "Save as new route" (that needs the server).

import { el, toast, withBusy, openSheet, chipGroup, field } from './ui.js';
import {
  state, placeById, hasCoords, CATEGORY_LABELS, activeRoute, createRoute, editRoute, routeOps, legMinutes,
  desireAverage, venuePoint, matchDay, setShowRoute,
} from './store.js';
import { planRoute, timeline, FOOD } from './route-plan.js';
import { formatWalk } from './geo.js';

const DRINK_OPTIONS = [
  { value: 'Pub', label: 'Pubs' }, { value: 'Whisky_Bar', label: 'Whisky bars' },
  { value: 'Cocktails', label: 'Cocktails' }, { value: 'Tasting', label: 'Tastings' },
];
const hhmm = (d) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const timeInputNow = () => { const d = new Date(); d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0); return hhmm(d); };
const KICKOFF_MARGIN_MIN = 30; // be at the ground this long before kickoff

function lodgingPoint() {
  const t = state.trip;
  return t && t.lodgingLat !== null && t.lodgingLat !== undefined ? { lat: t.lodgingLat, lng: t.lodgingLng, name: t.lodgingName || 'your lodging' } : null;
}

/** Open the planner. onShowOnMap() switches to the Map tab. */
export function openRoutePlanner({ onShowOnMap } = {}) {
  const md = matchDay();
  const ground = venuePoint();
  const lodging = lodgingPoint();
  const pinned = state.places.filter((p) => hasCoords(p) && p.category !== 'Anchor' && p.status !== 'Skipped')
    .sort((a, b) => a.name.localeCompare(b.name));

  // ---------- options ----------
  const opt = {
    start: state.myPos ? 'me' : lodging ? 'lodging' : 'place',
    startPlace: pinned[0]?.placeId || '',
    finish: md.active && ground ? 'ground' : 'loop',
    endPlace: '',
    stops: 4,
    maxLeg: 10,
    include: new Set(['Pub', 'Whisky_Bar', 'Cocktails']),
    food: true,
    preferNew: true,
    easyIn: md.active,
    startTime: timeInputNow(),
    stay: 40,
  };
  let shuffleCount = 0;
  let plan = null;

  const single = (options, key, label) => chipGroup({
    label, multi: false, options, selected: new Set([opt[key]]),
    onChange: (sel) => { opt[key] = [...sel][0]; shuffleCount = 0; draw(); },
  });
  const placeSelect = (key, emptyLabel) => {
    const s = el('select', { 'aria-label': emptyLabel, onchange: () => { opt[key] = s.value; shuffleCount = 0; draw(); } },
      emptyLabel ? el('option', { value: '' }, emptyLabel) : null,
      pinned.map((p) => el('option', { value: p.placeId }, `${p.name} (${CATEGORY_LABELS[p.category] || p.category})`)));
    s.value = opt[key];
    return s;
  };
  const toggle = (key, text) => el('label', { class: 'toggle' },
    el('input', { type: 'checkbox', checked: opt[key], onchange: (e) => { opt[key] = e.target.checked; shuffleCount = 0; draw(); } }),
    el('span', {}, text));

  const startOptions = [
    state.myPos ? { value: 'me', label: '📍 Where I am' } : null,
    lodging ? { value: 'lodging', label: '🏠 Lodging' } : null,
    { value: 'place', label: 'A place' },
  ].filter(Boolean);
  const finishOptions = [
    { value: 'loop', label: '🔁 Loop around here' },
    ground ? { value: 'ground', label: `🏉 On the way to ${ground.name}` } : null,
    lodging ? { value: 'lodging', label: '🏠 On the way home' } : null,
    { value: 'place', label: 'On the way to a place' },
  ].filter(Boolean);
  if (!startOptions.some((o) => o.value === opt.start)) opt.start = startOptions[0].value;

  const startPlaceSel = placeSelect('startPlace', null);
  const endPlaceSel = placeSelect('endPlace', 'Pick the place to finish at');
  const startPlaceField = field('Start at', startPlaceSel, 'It becomes the first stop.');
  const endPlaceField = field('Finish at', endPlaceSel, 'It becomes the last stop.');
  const timeInput = el('input', { type: 'time', value: opt.startTime, onchange: () => { opt.startTime = timeInput.value || timeInputNow(); draw(); } });

  const options = el('details', { class: 'planner__options' },
    el('summary', {}, 'Change start, finish, stops, walk…'),
    el('div', { class: 'stack-sm' },
    field('Start', single(startOptions, 'start', 'Start')),
    startPlaceField,
    field('Finish', single(finishOptions, 'finish', 'Finish'),
      'On the way: each stop takes you only a few minutes off the direct walk.'),
    endPlaceField,
    field('Stops', single([3, 4, 5, 6, 8].map((n) => ({ value: n, label: String(n) })), 'stops', 'Stops')),
    field('Longest walk between stops', single([5, 10, 15, 20].map((n) => ({ value: n, label: `~${n} min` })), 'maxLeg', 'Longest walk')),
    field('Places to include', chipGroup({
      label: 'Places to include', options: DRINK_OPTIONS, selected: opt.include,
      onChange: () => { shuffleCount = 0; draw(); },
    })),
    toggle('food', 'Keep food in the mix (never 3 drink stops in a row)'),
    toggle('preferNew', 'Favour places we haven\'t been'),
    toggle('easyIn', 'Easy to get into (leave out queue risk / ticket only)'),
    el('div', { class: 'planner__times' },
      field('Leave at', timeInput),
      field('Time at each stop', single([30, 40, 60].map((n) => ({ value: n, label: `${n} min` })), 'stay', 'Time at each stop')))));

  const preview = el('div', { class: 'stack-sm planner__preview', 'aria-live': 'polite' });
  const sheet = openSheet({ title: '✨ Plan a route', tall: true, content: [preview, options] });

  // ---------- planning ----------
  function points() {
    const startPlace = opt.start === 'place' ? placeById(opt.startPlace) : null;
    const start = opt.start === 'me' ? state.myPos : opt.start === 'lodging' ? lodging : startPlace;
    const endPlace = opt.finish === 'place' ? placeById(opt.endPlace) : null;
    const end = opt.finish === 'ground' ? ground : opt.finish === 'lodging' ? lodging : endPlace;
    return { start, startPlace, end, endPlace };
  }

  function startDate() {
    const [h, m] = (opt.startTime || timeInputNow()).split(':').map(Number);
    const d = new Date();
    d.setHours(h, m, 0, 0);
    // Planning for match day before it starts: use the match date.
    if (md.kickoff && md.msToKickoff > 0 && md.kickoff.toDateString() !== d.toDateString()) {
      const k = new Date(md.kickoff); k.setHours(h, m, 0, 0); return k;
    }
    return d;
  }

  function makePlan(stops, shuffled) {
    const { start, startPlace, end, endPlace } = points();
    const rand = mulberry(shuffled);
    return planRoute({
      places: state.places.map((p) => ({ ...p, desire: desireAverage(p) })),
      start, end, // a place to finish at is added as the last stop below
      first: startPlace, stops: endPlace ? Math.max(1, stops - 1) : stops,
      include: [...opt.include], food: opt.food, maxLeg: opt.maxLeg, preferNew: opt.preferNew, easyIn: opt.easyIn,
      exclude: endPlace ? [endPlace.placeId] : [],
      walk: (a, b) => legMinutes(a, b) ?? 99,
      shuffle: shuffled > 0, rand,
    });
  }

  function build() {
    const { start, end, endPlace } = points();
    if (!start) return { error: opt.start === 'place' ? 'Pick a place to start at.' : 'Your location isn\'t known yet. Turn on location or pick another start.' };
    if (opt.finish === 'place' && !endPlace) return { error: 'Pick the place to finish at.' };
    if (!opt.include.size && !opt.food) return { error: 'Pick at least one kind of place.' };

    let stops = opt.stops;
    let p = withEndPlace(makePlan(stops, shuffleCount), endPlace);
    // Ending at the ground on match day: fit the stops in before kickoff.
    const kickoff = opt.finish === 'ground' && md.kickoff && md.msToKickoff > 0 ? md.kickoff : null;
    let trimmed = 0;
    if (kickoff) {
      const latest = kickoff.getTime() - KICKOFF_MARGIN_MIN * 60000;
      while (p.stops.length > 1 && tl(p).finish.getTime() > latest) {
        stops = p.stops.length - 1;
        p = withEndPlace(makePlan(stops, shuffleCount), endPlace);
        trimmed++;
      }
      if (trimmed) p.notes.unshift(`Cut to ${p.stops.length} stop${p.stops.length === 1 ? '' : 's'} to get to the ground in time for kickoff.`);
    }
    return { plan: p, end, endPlace, kickoff };
  }

  /** "On the way to a place": the place itself is the last stop. */
  function withEndPlace(p, endPlace) {
    if (!endPlace) return p;
    p.reasons[endPlace.placeId] = 'where you finish';
    // The plan already ends with the walk to it (legs has one more than stops), unless it found no stops.
    const legs = p.legs.length > p.stops.length ? p.legs : [...p.legs, legMinutes(points().start, endPlace) ?? 99];
    return { ...p, stops: [...p.stops, endPlace], legs, totalWalk: legs.reduce((t, m) => t + m, 0) };
  }

  const dwell = () => ({ drink: opt.stay, food: Math.min(opt.stay, 45), other: opt.stay });
  const tl = (p) => timeline(p, { startAt: startDate(), dwell: dwell() });

  // ---------- preview ----------
  function draw() {
    startPlaceField.hidden = opt.start !== 'place';
    endPlaceField.hidden = opt.finish !== 'place';
    const r = build();
    if (r.error) { plan = null; preview.replaceChildren(el('p', { class: 'warn-line' }, r.error)); return; }
    plan = r.plan;
    if (!plan.stops.length) {
      preview.replaceChildren(...plan.notes.map((n) => el('p', { class: 'warn-line' }, n)));
      return;
    }
    const times = tl(plan);
    const finishLeg = plan.legs.length > plan.stops.length ? plan.legs[plan.legs.length - 1] : null;
    const endName = r.end && !r.endPlace ? (opt.finish === 'ground' ? r.end.name : opt.finish === 'lodging' ? r.end.name : '') : '';
    const route = activeRoute();

    preview.replaceChildren(
      el('h3', { class: 'planner__heading' }, `${plan.stops.length} stop${plan.stops.length === 1 ? '' : 's'} · ${formatWalk(plan.totalWalk)} walking · done ~${hhmm(times.finish)}`),
      ...plan.notes.map((n) => el('p', { class: 'warn-line' }, n)),
      el('ol', { class: 'planner__stops' }, plan.stops.map((p, i) => el('li', { class: 'planner__stop' },
        el('span', { class: 'planner__walk muted' }, `${i === 0 && opt.start !== 'place' ? 'Walk ' : '↓ '}${formatWalk(plan.legs[i])}`),
        el('div', { class: 'planner__row' },
          el('strong', {}, `${i + 1}. ${p.name}`),
          el('span', { class: 'muted' }, ` ${hhmm(times.stops[i].arrive)}–${hhmm(times.stops[i].leave)}`)),
        el('span', { class: 'muted planner__why' }, [FOOD.includes(p.category) ? `🍔 ${CATEGORY_LABELS[p.category]}` : CATEGORY_LABELS[p.category], plan.reasons[p.placeId]].filter(Boolean).join(' · '))))),
      endName ? el('p', { class: 'planner__end' },
        `Then ${formatWalk(finishLeg)} to ${endName}, arriving ~${hhmm(times.finish)}`,
        r.kickoff ? ` · kickoff ${hhmm(r.kickoff)} ${times.finish.getTime() <= r.kickoff.getTime() - KICKOFF_MARGIN_MIN * 60000 ? '✓' : '⚠ tight'}` : '') : null,
      el('p', { class: 'muted planner__note' }, 'Walking times are estimates from straight-line distance.'),
      el('div', { class: 'actions' },
        el('button', { class: 'btn btn--quiet', onclick: () => { shuffleCount++; draw(); } }, '🔀 Shuffle')),
      el('div', { class: 'stack-sm' },
        el('button', { class: 'btn btn--wide', onclick: (e) => saveAsNew(e.currentTarget) }, '＋ Save as a new route'),
        route ? el('button', { class: 'btn btn--wide btn--quiet', onclick: () => apply(route, 'replace') }, `Replace the stops in "${route.name}"`) : null,
        route && route.stops.length ? el('button', { class: 'btn btn--wide btn--quiet', onclick: () => apply(route, 'append') }, `Add to the end of "${route.name}"`) : null));
  }

  const ids = () => plan.stops.map((p) => p.placeId);

  async function saveAsNew(btn) {
    if (!plan) return;
    const suggested = opt.finish === 'ground' ? 'Match day crawl' : opt.finish === 'loop' ? 'Planned crawl' : 'Planned route';
    const name = prompt('Name for the new route', suggested);
    if (!name || !name.trim()) return;
    const stopIds = ids();
    await withBusy(btn, async () => {
      try {
        const r = await createRoute(name.trim().slice(0, 60));
        editRoute(r.routeId, routeOps.setStops(stopIds));
        done(`Saved "${r.name}" with ${stopIds.length} stops.`);
      } catch (err) {
        toast(navigator.onLine === false || ['NETWORK', 'TIMEOUT'].includes(err.code)
          ? 'A new route needs signal. You can replace or add to an existing route offline.'
          : `Route not saved: ${err.message}`, 'error', 7000);
      }
    });
  }

  function apply(route, how) {
    if (!plan) return;
    if (how === 'replace' && route.stops.length && !confirm(`Replace the ${route.stops.length} stop${route.stops.length === 1 ? '' : 's'} in "${route.name}" with this plan?`)) return;
    const before = route.stops.map((s) => s.placeId);
    editRoute(route.routeId, how === 'replace' ? routeOps.setStops(ids()) : routeOps.addMany(ids()));
    done(how === 'replace' ? `"${route.name}" now has the planned stops.` : `Added to the end of "${route.name}".`,
      { label: 'Undo', onClick: () => editRoute(route.routeId, routeOps.setStops(before)) });
  }

  function done(message, action) {
    sheet.close();
    setShowRoute(true);
    toast(message, 'ok', 7000, action || (onShowOnMap ? { label: 'View on map', onClick: onShowOnMap } : null));
  }

  draw();
  return sheet;
}

/** Small seeded random source, so "Shuffle" gives a new plan each tap but the same plan on redraw. */
function mulberry(seed) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
