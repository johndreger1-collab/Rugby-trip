// route-plan.js: "Plan a route for me". Pure planning logic, no screen code (so it
// can be tested on its own). Everything is an estimate from straight-line distance.
//
// Builds a crawl from the trip's places, either
//   a loop     around the start (end = null), or
//   on the way to an end point (the ground, the lodging, a place): each stop may take
//              you only a few minutes off the direct line, and the route keeps moving
//              towards the end.
// Rules it keeps:
//   - never 3 drink stops in a row when food is on (the same rhythm rule as the Route tab);
//   - no two food stops in a row, and at most one food stop per three stops;
//   - each walk between stops is at most maxLeg minutes when possible;
//   - best places first: your blended score, else how keen you both are (want to try),
//     else neutral; new places get a nudge up when "places we haven't been" is on.

export const DRINK = ['Pub', 'Whisky_Bar', 'Cocktails', 'Tasting'];
export const FOOD = ['Restaurant', 'Grab_and_Go'];
const HARD_TO_GET_INTO = ['queue_risk', 'ticket_only'];

const hasPin = (p) => p && p.lat !== null && p.lat !== undefined;

/** How good a stop looks, 0-100ish, and a short reason for the preview. */
function appeal(p, preferNew) {
  let base, why;
  if (p.blendedScore !== null && p.blendedScore !== undefined) { base = p.blendedScore; why = `rated ${p.blendedScore}`; }
  else if (p.desire) { base = p.desire * 25; why = `you're keen (${p.desire.toFixed(1).replace(/\.0$/, '')}/4)`; }
  else { base = 55; why = 'not rated yet'; }
  if (preferNew && p.status === 'Want') { base += 12; why += ', new to you'; }
  if (preferNew && p.status === 'Been') base -= 10;
  return { value: base, why };
}

/** No run of 3+ drink stops (food breaks a run; other kinds neither count nor break it). */
function rhythmOk(list) {
  let run = 0;
  for (const p of list) {
    if (DRINK.includes(p.category)) { run++; if (run >= 3) return false; }
    else if (FOOD.includes(p.category)) run = 0;
  }
  return true;
}

/**
 * Plan a route.
 * @param {object} o
 *   places    [{ placeId, name, category, lat, lng, status, blendedScore, desire, matchDayTags }]
 *   start     { lat, lng }
 *   end       { lat, lng, name } or null for a loop
 *   stops     how many stops to aim for
 *   include   drink categories to use (food is added when food is true)
 *   food      keep food in the mix (no 3 drinks in a row)
 *   maxLeg    longest walk between stops, minutes
 *   preferNew favour places you haven't been
 *   easyIn    leave out places tagged queue risk / ticket only
 *   exclude   placeIds to leave out (e.g. the end place itself)
 *   first     a place to start at: it is stop 1 and counts towards `stops`
 *   walk      (a, b) => minutes
 *   shuffle   pick among the top few instead of always the best (for "Shuffle")
 *   rand      random source (tests pass a fixed one)
 * @returns {{ stops, legs, totalWalk, notes, reasons }}
 *   legs: start -> stop 1, ..., last stop -> end (when there is an end)
 */
export function planRoute(o) {
  const {
    places, start, end = null, stops: want = 4, include = ['Pub', 'Whisky_Bar', 'Cocktails'], food = true,
    maxLeg = 10, preferNew = true, easyIn = false, exclude = [], first = null, walk, shuffle = false, rand = Math.random,
  } = o;
  const notes = [];
  const reasons = {};
  const allowed = new Set([...include, ...(food ? FOOD : [])]);
  const pool = places.filter((p) => hasPin(p) && p.category !== 'Anchor' && p.status !== 'Skipped'
    && allowed.has(p.category) && !exclude.includes(p.placeId) && p.placeId !== first?.placeId
    && !(easyIn && (p.matchDayTags || []).some((t) => HARD_TO_GET_INTO.includes(t))));
  if (!pool.length && !first) return { stops: [], legs: [], totalWalk: 0, notes: ['No places match these choices yet.'], reasons };

  const maxFood = Math.max(1, Math.ceil(want / 3));
  const detourLimit = maxLeg * 0.8 + 2; // minutes off the direct line allowed per stop
  // On the way to an end: a stop may add only a few minutes to the walk, and may not
  // take you much further from the end than you already are (no doubling back).
  const towardEnd = (cur, p) => walk(cur, p) + walk(p, end) - walk(cur, end) <= detourLimit
    && walk(p, end) <= walk(cur, end) + 2;
  const chosen = first ? [first] : [];
  if (first) reasons[first.placeId] = 'where you start';
  let stretched = false;

  for (let i = chosen.length; i < want; i++) {
    const cur = i === 0 ? start : chosen[i - 1];
    const lastTwoDrinks = chosen.length >= 2 && chosen.slice(-2).every((p) => DRINK.includes(p.category));
    const lastWasFood = chosen.length && FOOD.includes(chosen[chosen.length - 1].category);
    const foodCount = chosen.filter((p) => FOOD.includes(p.category)).length;
    // With food on and 3+ stops, make sure one food stop happens before the end.
    const mustFood = food && (lastTwoDrinks || (want >= 3 && i === want - 1 && foodCount === 0 && !lastWasFood));
    const noFood = !food || lastWasFood || foodCount >= maxFood;

    const fits = (p) => {
      if (chosen.includes(p)) return false;
      const isFood = FOOD.includes(p.category);
      if (mustFood && !isFood) return false;
      if (noFood && isFood) return false;
      if (end && !towardEnd(cur, p)) return false;
      return true;
    };
    let options = pool.filter(fits);
    if (!options.length && mustFood) {
      notes.push('No food stop fits here, so the route has drinks in a row: grab something on the way.');
      options = pool.filter((p) => !chosen.includes(p) && !FOOD.includes(p.category)
        && (!end || towardEnd(cur, p)));
    }
    if (!options.length) break;

    const near = options.filter((p) => walk(cur, p) <= maxLeg);
    if (!near.length) stretched = true;
    const scored = (near.length ? near : options).map((p) => {
      const a = appeal(p, preferNew);
      const leg = walk(cur, p);
      const progress = end ? walk(cur, end) - walk(p, end) : 0;
      return { p, why: a.why, score: a.value - 2.5 * leg + (end ? 3 * progress : 0) };
    }).sort((x, y) => y.score - x.score);

    let pick = scored[0];
    if (shuffle && scored.length > 1) {
      // Weighted pick among the top three: still good places, just different ones.
      const top = scored.slice(0, 3);
      const weights = top.map((s, k) => 3 - k);
      let r = rand() * weights.reduce((t, w) => t + w, 0);
      pick = top.find((s, k) => (r -= weights[k]) < 0) || top[0];
    }
    chosen.push(pick.p);
    reasons[pick.p.placeId] = pick.why;
  }

  if (chosen.length < want) notes.push(`Only ${chosen.length} stop${chosen.length === 1 ? '' : 's'} fit${chosen.length === 1 ? 's' : ''} these choices. Try a longer walk between stops or more kinds of place.`);
  if (stretched) notes.push(`Some walks are longer than ~${maxLeg} min: there was nothing closer.`);

  // Tidy the order (2-opt): shorter total walk, same start (and end), rhythm kept.
  const total = (list) => {
    let t = 0;
    let prev = start;
    for (const p of list) { t += walk(prev, p); prev = p; }
    if (end && list.length) t += walk(prev, end);
    return t;
  };
  let order = [...chosen];
  for (let improved = true, rounds = 0; improved && rounds < 30; rounds++) {
    improved = false;
    for (let i = first ? 1 : 0; i < order.length - 1; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const trial = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
        if ((!food || rhythmOk(trial)) && total(trial) < total(order) - 0.5) { order = trial; improved = true; }
      }
    }
  }

  const legs = [];
  let prev = start;
  for (const p of order) { legs.push(walk(prev, p)); prev = p; }
  if (end && order.length) legs.push(walk(prev, end));
  return { stops: order, legs, totalWalk: legs.reduce((t, m) => t + m, 0), notes, reasons };
}

/**
 * Arrival and leaving times for a plan.
 * dwell: minutes at each stop by kind. Returns { stops: [{ arrive, leave }], finish } (Dates).
 */
export function timeline(plan, { startAt = new Date(), dwell = { drink: 40, food: 30, other: 45 } } = {}) {
  let t = new Date(startAt).getTime();
  const out = [];
  plan.stops.forEach((p, i) => {
    t += plan.legs[i] * 60000;
    const arrive = new Date(t);
    const stay = DRINK.includes(p.category) ? dwell.drink : FOOD.includes(p.category) ? dwell.food : dwell.other;
    t += stay * 60000;
    out.push({ arrive, leave: new Date(t) });
  });
  if (plan.legs.length > plan.stops.length) t += plan.legs[plan.legs.length - 1] * 60000;
  return { stops: out, finish: new Date(t) };
}
