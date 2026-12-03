// spike.js: Phase 0 test page. Runs spikes S0-S8 and builds a copyable report.
// It is thrown away after Phase 0; the shared modules it imports (api, auth,
// geo, links, map) carry on into the real app.

import { CONFIG, isConfigured } from './config.js';
import { api, lastCallMs } from './api.js';
import { getSession, saveSession, clearSession, renderSignInButton, disableGoogleAutoSelect } from './auth.js';
import { getPosition, haversineMeters, walkMinutesEstimate, formatWalk, formatDistance, ESTIMATE_NOTE } from './geo.js';
import { directionsUrl, routeUrls, placeUrl, nearbySearchUrl, openExternal } from './links.js';
import { createMap } from './map.js';

const PAGE_START = performance.now();
const $ = (sel) => document.querySelector(sel);

const TESTS = [
  ['S0', 'Server connection (CORS)'],
  ['S1', 'Phone location'],
  ['S2', 'Sign in with Google'],
  ['S3', 'Map + 20 pins'],
  ['S4', 'Route links with waypoints'],
  ['S5', 'Geocode + walking time'],
  ['S6', 'Simultaneous saves'],
  ['S7', 'Live refresh'],
  ['S8', 'Place / nearby / pasted links'],
  ['P1', 'Phase 1 data API'],
];

const state = {
  me: null,          // { email, displayName }
  map: null,
  markers: [],
  myPos: null,
  firstTilesMs: null,
  bowBar: null,      // geocoded { lat, lng } once S5 runs
  geocodeOk: null,
  walkOk: null,
  pollTimer: null,
  pollCount: 0,
  lastRowCount: null,
  seenRows: null,    // Set of row keys seen so far (baseline taken on first poll)
  trips: [],
};
const results = {};
const notes = {};

// ---------- small UI helpers ----------

function setResult(id, status, detail = '') {
  results[id] = { status, detail };
  const card = document.querySelector(`[data-test="${id}"]`);
  if (card) {
    const chip = card.querySelector('[data-chip]');
    chip.dataset.status = status;
    chip.textContent = { pass: 'PASS', fail: 'FAIL', running: 'Running…', pending: 'Not run' }[status] || status;
    const detailEl = card.querySelector('[data-detail]');
    if (detailEl) detailEl.textContent = detail;
  }
  renderReport();
}

function toast(message, kind = 'info', ms = 4500) {
  const t = document.createElement('div');
  t.className = `toast toast--${kind}`;
  t.textContent = message;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), ms);
}

/** Show a spinner on `btn` while `fn` runs. Errors are shown as a toast and passed to onError. */
async function withBusy(btn, fn, onError) {
  if (btn) { btn.disabled = true; btn.classList.add('is-busy'); }
  try {
    return await fn();
  } catch (err) {
    toast(err.message, 'error');
    if (onError) onError(err);
    return undefined;
  } finally {
    if (btn) { btn.disabled = false; btn.classList.remove('is-busy'); }
  }
}

const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

/** Pass / Fail buttons plus a note box, for tests only a person can judge. */
function renderManual(id, question, notePlaceholder) {
  const box = document.querySelector(`[data-manual="${id}"]`);
  box.replaceChildren();
  const q = document.createElement('span');
  q.textContent = question;
  const pass = document.createElement('button');
  pass.className = 'btn btn--pass'; pass.textContent = 'It worked';
  const fail = document.createElement('button');
  fail.className = 'btn btn--fail'; fail.textContent = 'It failed';
  const note = document.createElement('input');
  note.type = 'text'; note.placeholder = notePlaceholder; note.className = 'note-input';
  note.setAttribute('aria-label', notePlaceholder);
  note.addEventListener('input', () => { notes[id] = note.value.trim(); renderReport(); });
  const mark = (status) => {
    pass.setAttribute('aria-pressed', String(status === 'pass'));
    fail.setAttribute('aria-pressed', String(status === 'fail'));
    setResult(id, status, results[id]?.detail || '');
  };
  pass.onclick = () => mark('pass');
  fail.onclick = () => mark('fail');
  box.append(q, pass, fail, note);
}

function renderReport() {
  const lines = [
    'Rugby Trip: Phase 0 spike results',
    `When: ${new Date().toISOString()}`,
    `Device: ${navigator.userAgent}`,
    `Signed in: ${state.me ? 'yes' : 'no'}`,
    `Site: ${location.origin}`,
    '',
  ];
  for (const [id, name] of TESTS) {
    const r = results[id] || { status: 'pending', detail: '' };
    lines.push(`${id} ${r.status.toUpperCase()}: ${name}`);
    if (r.detail) lines.push(`   ${r.detail.replace(/\n/g, '\n   ')}`);
    if (notes[id]) lines.push(`   Note: ${notes[id]}`);
  }
  $('#report').textContent = lines.join('\n');
}

// ---------- S0: server connection ----------

async function runPing() {
  setResult('S0', 'running');
  await withBusy($('#btn-ping'), async () => {
    const data = await api('ping', { echo: 'hello' });
    const ok = data && data.pong && data.echo === 'hello';
    setResult('S0', ok ? 'pass' : 'fail', `Round trip ${secs(lastCallMs)}. Server time ${data.serverTime}.`);
  }, (err) => setResult('S0', 'fail', `${err.code}: ${err.message}`));
}

// ---------- S2: sign in ----------

async function onIdToken(idToken) {
  setResult('S2', 'running');
  try {
    const s = await api('login', { idToken });
    saveSession(s);
    await confirmSession();
  } catch (err) {
    toast(err.message, 'error');
    setResult('S2', 'fail', err.code === 'NOT_A_MEMBER' ? `${err.code}: ${err.message}` : signInHelp(`${err.code}: ${err.message}`));
  }
}

async function confirmSession() {
  const me = await api('whoAmI');
  state.me = me;
  $('#who').textContent = me.email;
  $('#signin-button').hidden = true;
  $('#btn-signout').hidden = false;
  setResult('S2', 'pass', `Server says you are ${me.email} (${me.displayName}). Sign-in check took ${secs(lastCallMs)}.`);
  loadPins();
  startPolling();
  p1Check();
}

async function showSignedOut() {
  state.me = null;
  stopPolling();
  $('#who').textContent = 'Not signed in';
  $('#btn-signout').hidden = true;
  const slot = $('#signin-button');
  slot.hidden = false;
  setResult('S2', 'running', 'Waiting for the Google sign-in button…');
  try {
    await renderSignInButton(slot, onIdToken);
    // Google gives no error event when it refuses to draw the button (wrong
    // origin or client ID), so check after a few seconds whether anything showed.
    setTimeout(() => {
      if (state.me) return;
      // Measure what Google put inside the slot (the slot itself has a minimum height).
      const drawn = Math.max(0, ...[...slot.children].map((c) => c.offsetHeight));
      if (drawn >= 30) {
        setResult('S2', 'running', 'Tap the Google button above to sign in.');
      } else {
        setResult('S2', 'fail', signInHelp('The Google sign-in button did not appear.'));
      }
    }, 6000);
  } catch (err) {
    setResult('S2', 'fail', signInHelp(err.message));
  }
  $('#poll-line').textContent = 'Waiting for sign-in…';
}

/** Checklist shown when Google's button will not appear or sign-in fails. */
function signInHelp(reason) {
  const id = String(CONFIG.OAUTH_CLIENT_ID);
  return [
    reason,
    'Check:',
    `1. Google Cloud → Google Auth Platform → Clients → your Web client → Authorized JavaScript origins must be exactly ${location.origin} (no path, no / at the end). After saving, it can take from 5 minutes to a few hours to start working.`,
    `2. OAUTH_CLIENT_ID in js/config.js must be that client's ID. This page has ${id.slice(0, 14)}…${id.slice(-30)}`,
    '3. Turn off ad or content blockers for this site (they can block accounts.google.com).',
    '4. Google Auth Platform → Audience: both emails are listed as test users.',
  ].join('\n');
}

async function signOut() {
  await withBusy($('#btn-signout'), async () => {
    try { await api('logout'); } catch { /* sign out locally anyway */ }
    clearSession();
    disableGoogleAutoSelect();
    toast('Signed out');
    await showSignedOut();
  });
}

// ---------- S1: location ----------

async function runLocate() {
  setResult('S1', 'running');
  await withBusy($('#btn-locate'), async () => {
    const pos = await getPosition();
    state.myPos = pos;
    state.map?.setYouAreHere(pos);
    let extra = '';
    if (state.markers.length) {
      const nearest = state.markers
        .map((m) => ({ m, d: haversineMeters(pos, m) }))
        .sort((a, b) => a.d - b.d)[0];
      extra = `\nNearest test pin: ${nearest.m.name}, ${formatDistance(nearest.d)}, ${formatWalk(walkMinutesEstimate(nearest.d))} walk (estimate).`;
    }
    setResult('S1', 'pass', `${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)} (±${pos.accuracy} m) in ${secs(pos.ms)}.${extra}`);
  }, (err) => setResult('S1', 'fail', err.message));
}

// ---------- S3: map and pins ----------

function initMap() {
  if (!window.L) {
    setResult('S3', 'fail', 'Leaflet did not load from the CDN (unpkg). Fallback: commit Leaflet files into the repo.');
    return;
  }
  state.map = createMap($('#map'), {
    onFirstTiles: () => { state.firstTilesMs = Math.round(performance.now() - PAGE_START); }, // first tile image arrived
    onPinTap: (p) => {
      let walk = '';
      if (state.myPos) {
        const d = haversineMeters(state.myPos, p);
        walk = ` · ${formatWalk(walkMinutesEstimate(d))} from you`;
      }
      const score = p.kind === 'anchor' ? 'not rated' : (p.score === null ? 'unrated' : `score ${p.score}`);
      $('#pin-tap').textContent = `Tapped: ${p.title} · ${p.category} · ${score}${walk}`;
      $('#pin-tap').title = ESTIMATE_NOTE;
    },
  });
}

async function loadPins() {
  if (!state.map) return;
  setResult('S3', 'running');
  await withBusy($('#btn-pins'), async () => {
    const started = performance.now();
    const markers = await api('getMarkers');
    state.markers = markers;
    state.map.setPins(markers.map((m) => ({
      ...m, title: m.name, kind: m.category === 'Anchor' ? 'anchor' : 'place',
    })));
    state.map.fitAll();
    const pinMs = Math.round(performance.now() - started);
    const count = state.map.countPins();

    // Give tiles a moment if they have not arrived yet.
    for (let i = 0; i < 50 && state.firstTilesMs === null; i++) await new Promise((r) => setTimeout(r, 200));
    const tiles = state.firstTilesMs === null ? 'NOT loaded after 10 s' : `first tiles ${secs(state.firstTilesMs)} after page open`;
    const ok = count === 20 && state.firstTilesMs !== null && pinMs <= 3500;
    setResult('S3', ok ? 'pass' : 'fail',
      `${count} pins drawn, ${secs(pinMs)} from request to pins on the map; ${tiles}. Connection: ${navigator.connection?.effectiveType || 'unknown'}.`);
  }, (err) => setResult('S3', 'fail', `${err.code}: ${err.message}`));
}

// ---------- S5: geocode + walking time ----------

function updateS5() {
  if (state.geocodeOk === null || state.walkOk === null) {
    setResult('S5', 'running', results.S5?.detail || '');
    return;
  }
  setResult('S5', state.geocodeOk && state.walkOk ? 'pass' : 'fail', results.S5?.detail || '');
}

async function runGeocode() {
  await withBusy($('#btn-geocode'), async () => {
    const rows = await api('geocodeTest');
    const list = $('#geocode-list');
    list.replaceChildren();
    const pins = [];
    let found = 0;
    rows.forEach((r, i) => {
      const li = document.createElement('li');
      if (r.result) {
        found++;
        li.textContent = `${r.query} → ${r.result.formattedAddress} (${r.result.lat.toFixed(5)}, ${r.result.lng.toFixed(5)}). ${r.result.matchNote}.`;
        pins.push({ lat: r.result.lat, lng: r.result.lng, label: String(i + 1), title: r.query });
        if (/bow bar/i.test(r.query)) state.bowBar = { lat: r.result.lat, lng: r.result.lng };
      } else {
        li.textContent = `${r.query} → not found${r.error ? ` (${r.error})` : ''}`;
      }
      list.appendChild(li);
    });
    state.map?.setExtraPins('geocode', pins);
    state.map?.fitAll();
    state.geocodeOk = found === rows.length;
    results.S5 = { status: 'running', detail: [`Geocoded ${found}/${rows.length} pubs in ${secs(lastCallMs)}.`, results.S5?.detail?.split('\n').find((l) => l.startsWith('Walk')) || ''].filter(Boolean).join('\n') };
    updateS5();
    renderManual('S5', 'Are the purple pins on the right buildings?', 'How many pins would you have to move? (e.g. "1 of 5, Kay\'s Bar")');
  }, () => { state.geocodeOk = false; updateS5(); });
}

async function runWalk() {
  await withBusy($('#btn-walk'), async () => {
    const w = await api('walkingTimeTest');
    state.walkOk = w.seconds > 0;
    const walkLine = `Walking time from Google: ${w.text}, ${w.distanceText} (Haymarket → Waverley).`;
    const geoLine = results.S5?.detail?.split('\n').find((l) => l.startsWith('Geocoded')) || '';
    results.S5 = { status: 'running', detail: [geoLine, walkLine].filter(Boolean).join('\n') };
    updateS5();
  }, () => { state.walkOk = false; updateS5(); });
}

// ---------- S6: simultaneous saves ----------

async function writeRows(count, btn) {
  if (!state.me) return toast('Sign in first.', 'error');
  setResult('S6', 'running');
  await withBusy(btn, async () => {
    const before = state.lastRowCount;
    const batch = `${state.me.email.split('@')[0].slice(0, 20)}-${Date.now()}`;
    const started = performance.now();
    const settled = await Promise.allSettled(
      Array.from({ length: count }, (_, i) => api('writeTestRow', { batch, seq: i + 1, clientTime: new Date().toISOString() })),
    );
    const okCount = settled.filter((s) => s.status === 'fulfilled').length;
    const errors = settled.filter((s) => s.status === 'rejected').map((s) => s.reason.code);
    const ms = Math.round(performance.now() - started);

    await new Promise((r) => setTimeout(r, 1500));
    const p = await api('spikePoll');
    handlePoll(p);
    const inSheet = p.byBatch[batch] || 0;
    const grew = before === null ? 'unknown' : String(p.rowCount - before);
    const ok = okCount === count && inSheet === count;
    setResult('S6', ok ? 'pass' : 'fail',
      `This phone: ${okCount}/${count} saves succeeded in ${secs(ms)}; ${inSheet} of them found in the Sheet.` +
      `${errors.length ? ` Errors: ${errors.join(', ')}.` : ''}\nLog grew by ${grew} rows (expect 20 if both phones pressed "Write 10" together).`);
  }, (err) => setResult('S6', 'fail', `${err.code}: ${err.message}`));
}

// ---------- S7: polling ----------

function handlePoll(p) {
  state.lastRowCount = p.rowCount;
  const key = (r) => `${r.email}|${r.batch}|${r.seq}|${r.serverTime}`;

  if (!state.seenRows) {
    state.seenRows = new Set(p.last.map(key)); // baseline: ignore rows that existed before this page opened
  } else {
    for (const r of p.last) {
      const k = key(r);
      if (state.seenRows.has(k)) continue;
      state.seenRows.add(k);
      if (state.me && r.email !== state.me.email && results.S7?.status !== 'pass') {
        // Both timestamps come from the server clock, so phone clock differences do not matter.
        const delayMs = new Date(p.serverTime) - new Date(r.serverTime);
        setResult('S7', delayMs <= 35000 ? 'pass' : 'fail',
          `Saw a row from ${r.email} ${secs(delayMs)} after it was saved (poll every ${CONFIG.REFRESH_SECONDS} s).`);
      }
    }
  }

  $('#poll-line').textContent = `Poll #${state.pollCount} · ${p.rowCount} rows in SpikeLog · ${new Date().toLocaleTimeString()}`;
  const ul = $('#poll-last');
  ul.replaceChildren(...p.last.map((r) => {
    const li = document.createElement('li');
    li.textContent = `${r.email} · batch ${r.batch} #${r.seq} · ${new Date(r.serverTime).toLocaleTimeString()}`;
    return li;
  }));
}

async function pollOnce() {
  if (!state.me) return;
  state.pollCount++;
  try {
    handlePoll(await api('spikePoll'));
    if (!results.S7 || results.S7.status === 'pending') {
      setResult('S7', 'running', 'Polling. Press "Write 1 row" on the OTHER phone and watch this card.');
    }
  } catch (err) {
    $('#poll-line').textContent = `Poll #${state.pollCount} failed: ${err.message}`;
  }
}

function startPolling() {
  stopPolling();
  const loop = async () => {
    if (document.visibilityState === 'visible') await pollOnce();
    state.pollTimer = setTimeout(loop, CONFIG.REFRESH_SECONDS * 1000);
  };
  loop();
}

function stopPolling() {
  clearTimeout(state.pollTimer);
  state.pollTimer = null;
}

document.addEventListener('visibilitychange', () => {
  // Coming back from Google Maps: refresh straight away instead of waiting up to 20 s.
  if (document.visibilityState === 'visible' && state.me) startPolling();
});

// ---------- S4 + S8: Google Maps links ----------

function openRoute(waypointCount) {
  if (state.markers.length < waypointCount + 2) return toast('Pins are not loaded yet. Sign in first.', 'error');
  const pts = state.markers.slice(0, waypointCount + 2);
  // Unsplit link, to see how many waypoints Google really accepts.
  const [single] = routeUrls(pts, { maxWaypoints: 50 });
  openExternal(single.url);

  // Also offer the split-into-legs version (9 waypoints per leg).
  const legs = routeUrls(pts, { maxWaypoints: 9 });
  const box = $('#route-legs');
  box.replaceChildren();
  if (legs.length > 1) {
    legs.forEach((leg, i) => {
      const b = document.createElement('button');
      b.className = 'btn btn--quiet';
      b.textContent = `Leg ${i + 1}: stops ${leg.from}–${leg.to}`;
      b.onclick = () => openExternal(leg.url);
      box.appendChild(b);
    });
  }
  renderManual('S4', `Opened a route with ${pts.length} stops (${waypointCount} waypoints). Did Google Maps show every stop?`,
    'Most waypoints that worked (phone browser vs Maps app)');
}

function openBowBarDirections() {
  const dest = state.bowBar || 'The Bow Bar, Victoria Street, Edinburgh';
  openExternal(directionsUrl(dest));
  renderS8Manual();
}

function renderS8Manual() {
  if (!document.querySelector('[data-manual="S8"]').childElementCount) {
    renderManual('S8', 'Did the walk, view, nearby and pasted-link tests all work?', 'Which ones failed, if any?');
  }
}

async function resolveLink() {
  const url = $('#link-input').value.trim();
  if (!url) return toast('Paste a link first.', 'error');
  await withBusy($('#btn-resolve'), async () => {
    const r = await api('resolveMapsLink', { url });
    const detail = `Resolved: ${r.name || '(no name in link)'} at ${r.lat.toFixed(5)}, ${r.lng.toFixed(5)} (${r.precision}) in ${secs(lastCallMs)}.`;
    document.querySelector('[data-test="S8"] [data-detail]').textContent = detail;
    results.S8 = { status: results.S8?.status || 'running', detail };
    state.map?.setExtraPins('link', [{ lat: r.lat, lng: r.lng, label: 'L', title: r.name || 'Pasted link' }]);
    state.map?.panTo(r, 17);
    toast('Link resolved: check the "L" pin on the map.', 'ok');
    renderS8Manual();
    renderReport();
  });
}

// ---------- P1: Phase 1 data API ----------

function renderTrips() {
  const ul = $('#p1-trips');
  ul.replaceChildren(...state.trips.map((t) => {
    const li = document.createElement('li');
    li.textContent = `${t.city}${t.fixture ? `: ${t.fixture}` : ''} · you are ${t.myRole} · ${t.memberCount} member${t.memberCount === 1 ? '' : 's'}`;
    return li;
  }));
  $('#btn-p1-trip').hidden = state.trips.some((t) => t.city === 'Edinburgh');
}

async function p1Check() {
  if (!state.me) return toast('Sign in first.', 'error');
  setResult('P1', 'running');
  await withBusy($('#btn-p1-check'), async () => {
    const me = await api('whoAmI');
    const settings = await api('getSettings');
    state.trips = await api('getMyTrips');
    renderTrips();
    const ok = settings && settings.SplitThreshold !== undefined && Array.isArray(state.trips);
    setResult('P1', ok ? 'pass' : 'fail',
      `Data API works. ${Object.keys(settings).length} settings loaded (split threshold ${settings.SplitThreshold}, currency ${settings.Currency}). ` +
      `You are in ${state.trips.length} trip${state.trips.length === 1 ? '' : 's'}.${me.isAppOwner ? ' You are an app owner.' : ''}`);
  }, (err) => setResult('P1', 'fail', err.code === 'NOT_FOUND'
    ? `${err.message} The new back-end code is not live yet: in Apps Script use Deploy → Manage deployments → pencil → Version: New version → Deploy.`
    : `${err.code}: ${err.message}`));
}

async function p1CreateTrip() {
  if (!state.me) return toast('Sign in first.', 'error');
  await withBusy($('#btn-p1-trip'), async () => {
    const trip = await api('createTrip', { city: 'Edinburgh', venueName: 'Murrayfield Stadium' });
    toast(`Trip created: ${trip.city}`, 'ok');
    state.trips = await api('getMyTrips');
    renderTrips();
  });
}

async function p1AddMember() {
  const trip = state.trips.find((t) => t.myRole === 'Owner');
  if (!trip) return toast('Create the Edinburgh trip first (or tap Check data API).', 'error');
  const email = $('#p1-email').value.trim();
  const displayName = $('#p1-name').value.trim();
  if (!email) return toast('Enter their Google email.', 'error');
  await withBusy($('#btn-p1-member'), async () => {
    const members = await api('addMember', { tripId: trip.tripId, email, displayName });
    toast(`${email} added. They can sign in now.`, 'ok', 6000);
    $('#p1-email').value = '';
    $('#p1-name').value = '';
    document.querySelector('[data-test="P1"] [data-detail]').textContent =
      `Members of ${trip.city}: ${members.map((m) => `${m.displayName} (${m.role})`).join(', ')}.`;
    state.trips = await api('getMyTrips');
    renderTrips();
  });
}

// ---------- start-up ----------

/** Explain exactly which config.js value is wrong, showing what this page actually loaded. */
function configProblems() {
  const show = (v) => `"${String(v).slice(0, 60)}${String(v).length > 60 ? '…' : ''}"`;
  const out = [];
  const url = String(CONFIG.API_URL);
  const id = String(CONFIG.OAUTH_CLIENT_ID);
  if (url.includes('PASTE_')) out.push('API_URL still has the placeholder (this page loaded the old config.js: if you already saved it on GitHub, wait 10 minutes or open the site in a private tab).');
  else if (url !== url.trim()) out.push(`API_URL has a space at the start or end: ${show(url)}`);
  else if (!url.startsWith('https://script.google.com/')) out.push(`API_URL must start with https://script.google.com/ but is ${show(url)}`);
  else if (!url.endsWith('/exec')) out.push(`API_URL should end with /exec (Deploy → Manage deployments → Web app URL), but ends ${show(url.slice(-20))}`);
  if (id.startsWith('PASTE_')) out.push('OAUTH_CLIENT_ID still has the placeholder.');
  else if (id !== id.trim()) out.push(`OAUTH_CLIENT_ID has a space at the start or end: ${show(id)}`);
  else if (!id.endsWith('.apps.googleusercontent.com')) out.push(`OAUTH_CLIENT_ID must end with .apps.googleusercontent.com but is ${show(id)}`);
  return out.length ? out : ['Unknown problem: check both values in js/config.js.'];
}

function wire() {
  $('#btn-ping').onclick = runPing;
  $('#btn-signout').onclick = signOut;
  $('#btn-locate').onclick = runLocate;
  $('#btn-pins').onclick = loadPins;
  $('#btn-fit').onclick = () => state.map?.fitAll();
  $('#btn-geocode').onclick = runGeocode;
  $('#btn-walk').onclick = runWalk;
  $('#btn-write1').onclick = (e) => writeRows(1, e.currentTarget);
  $('#btn-write10').onclick = (e) => writeRows(10, e.currentTarget);
  document.querySelectorAll('[data-route]').forEach((b) => { b.onclick = () => openRoute(Number(b.dataset.route)); });
  $('#btn-dir').onclick = openBowBarDirections;
  $('#btn-view').onclick = () => { openExternal(placeUrl({ name: 'The Bow Bar', area: 'Old Town', city: 'Edinburgh' })); renderS8Manual(); };
  $('#btn-nearby').onclick = () => { openExternal(nearbySearchUrl('pubs', state.myPos || { lat: CONFIG.MAP_CENTER[0], lng: CONFIG.MAP_CENTER[1] })); renderS8Manual(); };
  $('#btn-resolve').onclick = resolveLink;
  $('#btn-p1-check').onclick = p1Check;
  $('#btn-p1-trip').onclick = p1CreateTrip;
  $('#btn-p1-member').onclick = p1AddMember;
  $('#btn-copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('#report').textContent);
      toast('Results copied', 'ok');
    } catch {
      toast('Copy failed: press and hold the results text to copy it.', 'error');
    }
  };
  window.addEventListener('auth-required', () => { toast('Please sign in again.', 'error'); showSignedOut(); });
}

async function start() {
  window.__spikeStarted = true; // tells the start-up check in index.html the code loaded
  for (const [id] of TESTS) setResult(id, 'pending');
  wire();
  initMap();

  if (!isConfigured()) {
    const problems = configProblems();
    const box = $('#config-warning');
    box.hidden = false;
    box.textContent = `js/config.js is not set up yet:\n• ${problems.join('\n• ')}`;
    box.style.whiteSpace = 'pre-line';
    setResult('S0', 'fail', problems.join(' '));
    return;
  }

  await runPing();

  if (getSession()) {
    try {
      await confirmSession();
      return;
    } catch {
      clearSession(); // expired or revoked: fall through to the sign-in button
    }
  }
  await showSignedOut();
}

start();
