/** @OnlyCurrentDoc */
/**
 * Code.gs: the API router.
 *
 * The GitHub Pages front end sends every request as:
 *   POST <exec URL>
 *   Content-Type: text/plain;charset=utf-8
 *   body: JSON string { action, token, payload }
 *
 * text/plain keeps it a CORS "simple request" (no preflight, which Apps Script
 * cannot answer). Apps Script always replies HTTP 200, so success or failure is
 * in the JSON body: { ok: true, data } or { ok: false, error: { code, message } }.
 *
 * The @OnlyCurrentDoc line above limits this script to the spreadsheet it is
 * bound to, so it cannot touch any other file in the Owner's Drive.
 */

// Actions that work without a session token.
var PUBLIC_ACTIONS = { ping: true, login: true };

// Action name -> function(caller, payload).
// Built inside a function, not at the top level: Apps Script loads files in
// order, so functions from the other files do not exist yet while Code.gs's
// top-level code runs.
function getActions_() {
  return {
    // Auth.gs
    ping: ping,
    login: login,
    logout: logout,
    whoAmI: whoAmI,
    // Data.gs (Phase 1)
    getMyTrips: getMyTrips,
    getTrip: getTrip,
    createTrip: createTrip,
    updateTrip: updateTrip,
    addMember: addMember,
    getPlaces: getPlaces,
    savePlace: savePlace,
    updatePlace: updatePlace,
    getCriteria: getCriteria,
    saveRating: saveRating,
    getRatings: getRatings,
    setDesireToTry: setDesireToTry,
    addCheckIn: addCheckIn,
    getCheckIns: getCheckIns,
    poll: poll,
    getRoutes: getRoutes,
    getRoute: getRoute,
    createRoute: createRoute,
    saveRouteStops: saveRouteStops,
    deleteRoute: deleteRoute,
    removeMember: removeMember,
    getAllCriteria: getAllCriteria,
    saveCriteria: saveCriteria,
    getSeedCities: getSeedCities,
    importSeed: importSeed,
    importCsv: importCsv,
    getTripRecap: getTripRecap,
    getExactWalkingTime: getExactWalkingTime,
    getRouteWalkingTimes: getRouteWalkingTimes,
    getSettings: getSettings,
    saveSettings: saveSettings,
    // Geo.gs
    geocodePlace: geocodePlace,
    resolveMapsLink: resolveMapsLink,
    // Spike.gs (Phase 0 test page; removed when the real app replaces it)
    getMarkers: spikeGetMarkers,
    writeTestRow: spikeWriteTestRow,
    spikePoll: spikePoll,
    geocodeTest: spikeGeocodeTest,
    walkingTimeTest: spikeWalkingTimeTest
  };
}

var MAX_BODY_CHARS = 200000;

/** Health check. Open the /exec URL in a browser to see it. */
function doGet() {
  return json_({ ok: true, data: { status: 'up', serverTime: new Date().toISOString() } });
}

/** Single entry point for the front end. */
function doPost(e) {
  try {
    var body = (e && e.postData && e.postData.contents) || '';
    if (body.length > MAX_BODY_CHARS) throw appError_('VALIDATION', 'Request too large.');

    var req;
    try {
      req = JSON.parse(body);
    } catch (parseErr) {
      throw appError_('VALIDATION', 'Request body must be JSON.');
    }

    var action = String(req.action || '');
    var actions = getActions_();
    var fn = Object.prototype.hasOwnProperty.call(actions, action) ? actions[action] : null;
    if (!fn) throw appError_('NOT_FOUND', 'Unknown action: ' + action.slice(0, 50));

    var caller = null;
    if (!PUBLIC_ACTIONS[action]) {
      caller = requireSession_(req.token); // throws AUTH_REQUIRED
    }

    var data = fn(caller, req.payload || {}, req.token);
    return json_({ ok: true, data: data === undefined ? null : data });
  } catch (err) {
    return json_({ ok: false, error: toPublicError_(err) });
  }
}

/** Unauthenticated round-trip test (spike S0). */
function ping(caller, payload) {
  return { pong: true, serverTime: new Date().toISOString(), echo: String(payload.echo || '').slice(0, 100) };
}

// ---------- helpers shared by all files ----------

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Create an error the router will return to the client as { code, message }. */
function appError_(code, message, extra) {
  var e = new Error(message);
  e.appCode = code;
  if (extra) e.extra = extra;
  return e;
}

/** Turn any thrown error into a safe public shape. Never leak stack traces. */
function toPublicError_(err) {
  if (err && err.appCode) {
    var out = { code: err.appCode, message: err.message };
    if (err.extra) out.extra = err.extra;
    return out;
  }
  var msg = String((err && err.message) || err);
  if (/too many times|quota|Limit Exceeded/i.test(msg)) {
    return { code: 'QUOTA', message: 'A Google daily limit was reached. Try again later or tomorrow.' };
  }
  console.error(err && err.stack ? err.stack : msg);
  return { code: 'SERVER_ERROR', message: 'Something went wrong on the server.' };
}

/** Run fn while holding the script lock. Every write goes through this. */
function withLock_(fn, timeoutMs) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(timeoutMs || 10000)) {
    throw appError_('LOCK_TIMEOUT', 'The app is busy saving someone else\'s change. Try again.');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/** Spike.gs only. Real data access goes through Data.gs. Get a tab, creating it with headers if missing. */
function getOrCreateSheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** Spike.gs only. Read a tab into an array of objects keyed by header. */
function readRows_(sheetName) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sh) throw appError_('SERVER_ERROR', 'Missing tab "' + sheetName + '". Run setupSpike() and initSpreadsheet() in the editor.');
  var values = sh.getDataRange().getValues();
  var headers = values.shift() || [];
  return values.map(function (row) {
    var o = {};
    headers.forEach(function (h, i) { o[h] = row[i]; });
    return o;
  });
}

/** Trimmed string with a maximum length; throws VALIDATION if required and empty. */
function str_(value, maxLen, required, fieldName) {
  var s = value === undefined || value === null ? '' : String(value).trim();
  if (required && !s) throw appError_('VALIDATION', (fieldName || 'Field') + ' is required.');
  if (s.length > maxLen) throw appError_('VALIDATION', (fieldName || 'Field') + ' is too long.');
  return s;
}

/** Number within a range; throws VALIDATION otherwise. */
function num_(value, min, max, fieldName) {
  var n = Number(value);
  if (!isFinite(n) || n < min || n > max) throw appError_('VALIDATION', (fieldName || 'Number') + ' is out of range.');
  return n;
}
