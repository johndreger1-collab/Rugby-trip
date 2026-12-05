// route-screen.js: the Route tab (section 7). An ordered list of stops with
// up/down reordering, estimated walking times between stops and a total, the
// rhythm warning (3+ drink stops in a row, no food), mark visited with the next
// stop highlighted, and a hand-off to Google Maps split into legs of 9 waypoints.

import { api } from './api.js';
import { el, toast, withBusy, openSheet, field } from './ui.js';
import {
  state, on, placeById, hasCoords, walkLabel, CATEGORY_LABELS, activeRoute, setActiveRoute, setShowRoute,
  createRoute, deleteRoute, editRoute, routeOps, legMinutes, rhythmWarnings, nextStopIndex, distanceMeters, cityName,
} from './store.js';
import { formatWalk, ESTIMATE_NOTE } from './geo.js';
import { routeUrls, directionsUrl, openExternal } from './links.js';
import { openPlaceCard } from './place-card.js';

// Spike S4: Google Maps showed at most 9 waypoints, so longer routes are split into legs.
const MAX_WAYPOINTS = 9;

export function initRouteScreen(root, { onShowOnMap }) {
  const body = el('div', { class: 'stack' });
  root.append(body);

  // ---------- route picker ----------
  function pickerCard(route) {
    const select = el('select', { 'aria-label': 'Route', onchange: () => setActiveRoute(select.value) },
      state.routes.map((r) => el('option', { value: r.routeId }, `${r.name} (${r.stops.length})`)));
    select.value = route.routeId;
    return el('section', { class: 'card route-head' },
      el('div', { class: 'route-head__row' },
        state.routes.length > 1 ? field('Route', select) : el('h2', { class: 'route-head__name' }, route.name),
        el('div', { class: 'route-head__tools' },
          el('button', { class: 'icon-btn icon-btn--bordered', 'aria-label': 'Rename route', title: 'Rename', onclick: () => rename(route) }, '✎'),
          el('button', { class: 'icon-btn icon-btn--bordered', 'aria-label': 'New route', title: 'New route', onclick: newRoute }, '＋'),
          el('button', { class: 'icon-btn icon-btn--bordered', 'aria-label': 'Delete route', title: 'Delete route', onclick: () => remove(route) }, '🗑'))));
  }

  async function newRoute() {
    const name = prompt('Name for the new route', state.routes.length ? `Route ${state.routes.length + 1}` : 'Crawl');
    if (!name || !name.trim()) return;
    await withBusy(null, async () => { await createRoute(name.trim().slice(0, 60)); toast('Route created', 'ok'); });
  }

  function rename(route) {
    const name = prompt('Rename route', route.name);
    if (!name || !name.trim() || name.trim() === route.name) return;
    editRoute(route.routeId, routeOps.rename(), name.trim().slice(0, 60));
  }

  async function remove(route) {
    if (!confirm(`Delete the route "${route.name}"? The places stay; only the route goes.`)) return;
    await withBusy(null, async () => { await deleteRoute(route.routeId); toast('Route deleted', 'ok'); });
  }

  // ---------- v1.1: exact walking times (Google) ----------
  // Fetched on request for the route as it is; any change to the stops drops them.
  const exact = new Map(); // routeId -> { sig, legs: [ { seconds } | null ] }
  const sigOf = (route) => route.stops.map((s) => s.placeId).join('|');
  const exactFor = (route) => { const e = exact.get(route.routeId); return e && e.sig === sigOf(route) ? e : null; };

  async function fetchExact(route, btn) {
    await withBusy(btn, async () => {
      const res = await api('getRouteWalkingTimes', { routeId: route.routeId });
      exact.set(route.routeId, { sig: sigOf(route), legs: res.legs });
      render();
      toast('Walking times from Google', 'ok');
    });
  }

  // ---------- v1.1: suggest a shorter order ----------
  // Keeps visited stops and the next stop where they are, then finds a shorter
  // walk through the rest (nearest neighbour, then 2-opt). Estimates only.
  const dismissed = new Set(); // route signatures the user said "not now" to

  function suggestOrder(route) {
    const visited = route.stops.filter((s) => s.visited);
    const rest = route.stops.filter((s) => !s.visited);
    const withPin = rest.filter((s) => hasCoords(placeById(s.placeId) || {}));
    const noPin = rest.filter((s) => !withPin.includes(s));
    if (withPin.length < 3) return null;
    const P = (s) => placeById(s.placeId);
    const cost = (order) => order.slice(1).reduce((t, s, i) => t + legMinutes(P(order[i]), P(s)), 0);
    // Nearest neighbour from the fixed first stop.
    const order = [withPin[0]];
    const left = withPin.slice(1);
    while (left.length) {
      const last = P(order[order.length - 1]);
      let bi = 0;
      left.forEach((s, i) => { if (legMinutes(last, P(s)) < legMinutes(last, P(left[bi]))) bi = i; });
      order.push(left.splice(bi, 1)[0]);
    }
    // 2-opt: reverse any stretch that makes the walk shorter (first stop stays first).
    for (let improved = true, rounds = 0; improved && rounds < 50; rounds++) {
      improved = false;
      for (let i = 1; i < order.length - 1; i++) {
        for (let j = i + 1; j < order.length; j++) {
          const trial = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
          if (cost(trial) < cost(order) - 0.01) { order.splice(0, order.length, ...trial); improved = true; }
        }
      }
    }
    const saves = cost(withPin) - cost(order);
    if (saves < 2) return null; // not worth reshuffling for under ~2 minutes
    return { ids: [...visited, ...order, ...noPin].map((s) => s.placeId), saves, names: order.map((s) => P(s).name) };
  }

  function suggestionCard(route) {
    if (dismissed.has(sigOf(route))) return null;
    const sug = suggestOrder(route);
    if (!sug) return null;
    return el('section', { class: 'card suggest' },
      el('p', { class: 'suggest__title' }, `💡 A shorter order saves ${formatWalk(sug.saves)} walking (estimate)`),
      el('p', { class: 'muted small' }, sug.names.join(' → ')),
      el('div', { class: 'actions' },
        el('button', {
          class: 'btn',
          onclick: () => {
            // By placeId, so it still applies cleanly if your mate changed the route meanwhile.
            editRoute(route.routeId, (stops) => [
              ...sug.ids.map((id) => stops.find((s) => s.placeId === id)).filter(Boolean),
              ...stops.filter((s) => !sug.ids.includes(s.placeId)),
            ]);
            toast('Route reordered. Check the food stops still fall in sensible places.', 'ok', 6000);
          },
        }, 'Use this order'),
        el('button', { class: 'btn btn--quiet', onclick: () => { dismissed.add(sigOf(route)); render(); } }, 'Keep mine')));
  }

  // ---------- next stop ----------
  function nextCard(route) {
    const i = nextStopIndex(route);
    if (!route.stops.length) return null;
    if (i < 0) return el('section', { class: 'card next-stop next-stop--done' }, el('strong', {}, '🏁 Every stop visited.'));
    const p = placeById(route.stops[i].placeId);
    if (!p) return null;
    const walk = walkLabel(p);
    return el('section', { class: 'card next-stop', 'aria-live': 'polite' },
      el('p', { class: 'next-stop__label' }, `Next stop · ${i + 1} of ${route.stops.length}`),
      el('p', { class: 'next-stop__name' }, p.name),
      el('p', { class: 'muted small', title: ESTIMATE_NOTE }, [CATEGORY_LABELS[p.category], walk ? `${walk} from you (estimate)` : ''].filter(Boolean).join(' · ')),
      p.hoursNote ? el('p', { class: 'warn-line' }, `⚠ ${p.hoursNote}`) : null,
      el('div', { class: 'actions' },
        el('button', { class: 'btn', onclick: () => openExternal(directionsUrl(hasCoords(p) ? p : [p.name, p.area, cityName()].filter(Boolean).join(', '))) }, '🚶 Go'),
        el('button', { class: 'btn btn--quiet', onclick: () => editRoute(route.routeId, routeOps.setVisited(p.placeId, true)) }, '✓ Visited')));
  }

  // ---------- summary + warnings ----------
  function summary(route) {
    const legs = route.stops.slice(1).map((s, i) => legMinutes(placeById(route.stops[i].placeId), placeById(s.placeId)));
    const known = legs.filter((m) => m !== null);
    const total = known.reduce((a, b) => a + b, 0);
    const missing = legs.length - known.length;
    const warnings = rhythmWarnings(route.stops);
    const ex = exactFor(route);
    const exactTotal = ex ? Math.round(ex.legs.reduce((t, l) => t + (l ? l.seconds : 0), 0) / 60) : null;
    const timeBtn = route.stops.length > 1 && !ex
      ? el('button', { class: 'btn btn--small btn--quiet', onclick: (e) => fetchExact(route, e.currentTarget) }, '⏱ Exact times from Google') : null;
    return [
      el('p', { class: 'route-summary', title: ex ? 'Walking times from Google Maps' : ESTIMATE_NOTE },
        `${route.stops.length} stop${route.stops.length === 1 ? '' : 's'}`,
        route.stops.length > 1 ? (ex ? ` · ${exactTotal} min walking in total (Google)` : ` · ${formatWalk(total)} walking in total (estimate)`) : '',
        missing ? ` · ${missing} leg${missing === 1 ? '' : 's'} unknown (a stop has no pin)` : ''),
      timeBtn,
      ...warnings.map((w) => el('p', { class: 'warn-line', role: 'note' },
        `🍺 Stops ${w.from}–${w.to}: ${w.count} drink stops in a row, no food. Add a food stop?`)),
    ];
  }

  // ---------- stops ----------
  /** "↓ ~6 min walk" (estimate) or "↓ 7 min walk (Google)" when exact times were fetched. */
  function legLine(route, i, estimate) {
    const ex = exactFor(route)?.legs[i - 1];
    if (ex) return el('p', { class: 'stop__leg stop__leg--exact', title: 'From Google Maps' }, `↓ ${Math.max(1, Math.round(ex.seconds / 60))} min walk (Google)`);
    return el('p', { class: 'stop__leg', title: ESTIMATE_NOTE }, estimate === null ? '↓ walk time unknown' : `↓ ${formatWalk(estimate)} walk`);
  }

  function stopRow(route, s, i, nextIndex) {
    const p = placeById(s.placeId);
    const prev = i > 0 ? placeById(route.stops[i - 1].placeId) : null;
    const leg = prev ? legMinutes(prev, p) : null;
    const isNext = i === nextIndex;
    const name = p ? p.name : '(place removed)';
    return el('li', { class: `stop${s.visited ? ' stop--visited' : ''}${isNext ? ' stop--next' : ''}` },
      i > 0 ? legLine(route, i, leg) : null,
      el('div', { class: 'stop__row' },
        el('span', { class: 'stop__num', 'aria-label': s.visited ? `Stop ${i + 1}, visited` : `Stop ${i + 1}` }, s.visited ? '✓' : String(i + 1)),
        el('button', { class: 'stop__main', onclick: () => p && openPlaceCard(p, { sequence: route.stops.map((x) => x.placeId) }) },
          el('strong', {}, name),
          el('span', { class: 'muted small' }, [p && CATEGORY_LABELS[p.category], isNext ? 'next' : '', s.note].filter(Boolean).join(' · '))),
        el('div', { class: 'stop__tools' },
          el('button', { class: 'icon-btn icon-btn--bordered', 'aria-label': `Move ${name} up`, disabled: i === 0, onclick: () => editRoute(route.routeId, routeOps.move(s.placeId, -1)) }, '↑'),
          el('button', { class: 'icon-btn icon-btn--bordered', 'aria-label': `Move ${name} down`, disabled: i === route.stops.length - 1, onclick: () => editRoute(route.routeId, routeOps.move(s.placeId, 1)) }, '↓'),
          el('button', { class: 'icon-btn icon-btn--bordered', 'aria-label': s.visited ? `Mark ${name} not visited` : `Mark ${name} visited`, 'aria-pressed': String(s.visited), onclick: () => editRoute(route.routeId, routeOps.setVisited(s.placeId, !s.visited)) }, '✓'),
          el('button', { class: 'icon-btn icon-btn--bordered', 'aria-label': `Remove ${name}`, onclick: () => removeStop(route, s.placeId, name) }, '✕'))));
  }

  function removeStop(route, placeId, name) {
    const at = route.stops.findIndex((s) => s.placeId === placeId);
    editRoute(route.routeId, routeOps.remove(placeId));
    toast(`${name} removed`, 'ok', 5000, {
      label: 'Undo',
      onClick: () => editRoute(route.routeId, (stops) => {
        if (stops.some((s) => s.placeId === placeId)) return stops;
        const copy = [...stops];
        copy.splice(Math.min(at, copy.length), 0, { placeId, visited: false, note: '', plannedArrival: '' });
        return copy;
      }),
    });
  }

  // ---------- Google Maps hand-off ----------
  function openInMaps(route) {
    const remaining = route.stops.filter((s) => !s.visited).map((s) => placeById(s.placeId)).filter((p) => p && hasCoords(p));
    if (!remaining.length) return toast('No unvisited stops with a pin.', 'error');
    const points = state.myPos ? [state.myPos, ...remaining] : remaining;
    if (points.length === 1) return openExternal(directionsUrl(points[0]));
    const legs = routeUrls(points, { maxWaypoints: MAX_WAYPOINTS });
    if (legs.length === 1) return openExternal(legs[0].url);
    // Too many stops for one Google Maps link: offer the legs in order, named by their ends.
    const label = (n) => (state.myPos && n === 1 ? 'you' : points[n - 1].name);
    openSheet({
      title: 'Open in Google Maps',
      content: [
        el('p', { class: 'muted' }, `Google Maps takes up to ${MAX_WAYPOINTS} stops per link, so this route is split into ${legs.length} legs. Open the next one when you finish each.`),
        el('div', { class: 'stack-sm' }, legs.map((leg, i) => el('button', { class: 'btn btn--wide', onclick: () => openExternal(leg.url) },
          `Leg ${i + 1}: ${label(leg.from)} → ${label(leg.to)} (${leg.to - leg.from + 1} stops)`))),
      ],
    });
  }

  // ---------- add stops ----------
  function openAddStops(route) {
    const search = el('input', { type: 'search', placeholder: 'Filter by name', autocomplete: 'off', 'aria-label': 'Filter places' });
    const list = el('div', { class: 'stack-sm' });
    const draw = () => {
      const current = activeRoute();
      const onRoute = new Set(current ? current.stops.map((s) => s.placeId) : []);
      const q = search.value.trim().toLowerCase();
      const options = state.places.filter((p) => p.category !== 'Anchor' && (!q || p.name.toLowerCase().includes(q)))
        .sort((a, b) => (distanceMeters(a) ?? Infinity) - (distanceMeters(b) ?? Infinity) || a.name.localeCompare(b.name));
      list.replaceChildren(...(options.length ? options.map((p) => el('button', {
        type: 'button', class: `list-btn${onRoute.has(p.placeId) ? ' list-btn--current' : ''}`, disabled: onRoute.has(p.placeId),
        onclick: () => { editRoute(route.routeId, routeOps.add(p.placeId)); draw(); },
      }, el('strong', {}, onRoute.has(p.placeId) ? `✓ ${p.name}` : `＋ ${p.name}`),
      el('span', { class: 'muted' }, [CATEGORY_LABELS[p.category], p.area, walkLabel(p)].filter(Boolean).join(' · '))))
        : [el('p', { class: 'muted' }, state.places.length ? 'No match.' : 'No places yet. Add some from the Map first.')]));
    };
    search.addEventListener('input', draw);
    draw();
    openSheet({ title: `Add stops to ${route.name}`, tall: true, content: [search, list] });
  }

  // ---------- render ----------
  function render() {
    const route = activeRoute();
    if (!state.trip) { body.replaceChildren(el('p', { class: 'muted' }, 'Pick or create a trip on the Trip tab first.')); return; }
    if (!route) {
      body.replaceChildren(el('section', { class: 'card stack-sm' },
        el('h2', {}, 'No route yet'),
        el('p', { class: 'muted' }, 'Plan your crawl: add stops, put them in order, and follow it on the night. Your mate sees the same route.'),
        el('button', { class: 'btn', onclick: newRoute }, '＋ Create a route')));
      return;
    }
    const nextIndex = nextStopIndex(route);
    body.replaceChildren(...[
      pickerCard(route),
      nextCard(route),
      suggestionCard(route),
      el('section', { class: 'card stack-sm' },
        ...summary(route),
        route.stops.length
          ? el('ol', { class: 'stops' }, route.stops.map((s, i) => stopRow(route, s, i, nextIndex)))
          : el('p', { class: 'muted' }, 'No stops yet. Add some below, or use "＋ Add to route" on any place card.'),
        el('div', { class: 'actions' },
          el('button', { class: 'btn', onclick: () => openAddStops(route) }, '＋ Add stops'),
          route.stops.length ? el('button', { class: 'btn btn--quiet', onclick: () => openInMaps(route) }, 'Open in Google Maps') : null),
        route.stops.length > 1 ? el('label', { class: 'toggle' },
          el('input', { type: 'checkbox', checked: state.showRoute, onchange: (e) => setShowRoute(e.target.checked) }),
          el('span', {}, 'Show on the map (dashed line, approximate)')) : null,
        route.stops.length > 1 ? el('button', { class: 'btn btn--quiet', onclick: () => { setShowRoute(true); onShowOnMap(); } }, '🗺 View on map') : null),
    ].filter(Boolean));
  }

  on('routes', render);
  on('places', render);
  on('trip', render);
  let lastPos = 0;
  on('position', () => { if (Date.now() - lastPos > 10000) { lastPos = Date.now(); render(); } });
  render();
}
