/**
 * Data.gs: the data-access layer. ALL reads and writes of the spreadsheet go
 * through this file, so storage can be swapped later without touching the
 * router or the front end.
 *
 * Conventions
 *  - Every tab has a header row; columns are found by header name, not position.
 *  - Every data column is formatted as plain text, so Sheets never turns
 *    "2026-12-01" into a date or "007" into 7. Types are restored on read (SCHEMA).
 *  - The API speaks camelCase (placeId); the Sheet uses the spec's headers (PlaceID).
 *  - Every write holds the script lock (withLock_ in Code.gs).
 *  - Nothing in this file runs at load time except plain constants, because
 *    Apps Script loads files in order and other files' functions may not exist yet.
 */

// ---------------------------------------------------------------- schema

var SCHEMA = {
  Trips: {
    headers: ['TripID', 'City', 'StartDate', 'EndDate', 'Fixture', 'KickoffISO', 'VenueName', 'VenueLat', 'VenueLng',
      'LodgingName', 'LodgingLat', 'LodgingLng', 'CreatedBy', 'CreatedAt'],
    types: { VenueLat: 'num', VenueLng: 'num', LodgingLat: 'num', LodgingLng: 'num' }
  },
  Members: { headers: ['TripID', 'Email', 'DisplayName', 'Role', 'AddedAt'], types: {} },
  Places: {
    headers: ['PlaceID', 'TripID', 'Name', 'Category', 'Area', 'Address', 'Lat', 'Lng', 'CoordSource', 'CoordConfirmed',
      'GoogleMapsUrl', 'Source', 'DesireToTry', 'LocalTags', 'MatchDayTags', 'HoursNote', 'Notes', 'LastVerified',
      'AddedBy', 'CreatedAt', 'UpdatedAt'],
    types: { Lat: 'num', Lng: 'num', CoordConfirmed: 'bool', DesireToTry: 'json' }
  },
  Ratings: {
    headers: ['RatingID', 'PlaceID', 'TripID', 'UserEmail', 'VisitTimestamp', 'ScoresJSON', 'PersonScore', 'WouldReturn',
      'PintPrice', 'Notes', 'CreatedAt'],
    types: { ScoresJSON: 'json', PersonScore: 'num', PintPrice: 'num' }
  },
  CheckIns: {
    headers: ['CheckInID', 'TripID', 'UserEmail', 'PlaceID', 'Type', 'Value', 'Timestamp', 'Lat', 'Lng'],
    types: { Lat: 'num', Lng: 'num' }
  },
  Routes: {
    headers: ['RouteID', 'TripID', 'RouteName', 'StopOrder', 'PlaceID', 'PlannedArrival', 'StopNote', 'Visited',
      'UpdatedBy', 'UpdatedAt'],
    types: { StopOrder: 'num', Visited: 'bool' }
  },
  Criteria: {
    headers: ['Category', 'CriterionKey', 'Label', 'Weight', 'Active', 'SortOrder'],
    types: { Weight: 'num', Active: 'bool', SortOrder: 'num' }
  },
  Settings: { headers: ['Key', 'Value'], types: {} },
  Seed: {
    headers: ['City', 'Name', 'Category', 'Area', 'Lat', 'Lng', 'GoogleMapsUrl', 'LocalTags', 'MatchDayTags', 'HoursNote',
      'Notes', 'LastVerified', 'VerifyFlag'],
    types: { Lat: 'num', Lng: 'num' }
  },
  Sessions: {
    headers: ['TokenHash', 'Email', 'DisplayName', 'CreatedAt', 'LastSeenAt', 'ExpiresAt'],
    types: {}
  }
};

var SESSIONS_TAB = 'Sessions';
var SESSIONS_HEADERS = SCHEMA.Sessions.headers;

var PLACE_CATEGORIES = ['Pub', 'Restaurant', 'Cocktails', 'Grab_and_Go', 'Whisky_Bar', 'Sight', 'Tasting', 'Anchor'];
var COORD_SOURCES = ['Geocoded', 'Manual', 'Link', 'Seed'];

// Section 5.3 and 5.4 defaults. The type of each default decides how the value is read back.
var SETTINGS_DEFAULTS = [
  ['ScoreRed', 35], ['ScoreAmber', 60], ['ScoreLightGreen', 80], ['SplitThreshold', 30],
  ['NearbyDefaultMinutes', 10], ['RefreshSeconds', 20], ['PacingEnabled', false], ['PacingFoodNudgeDrinks', 4],
  ['PacingWindDownHour', 21], ['Currency', 'GBP'], ['WalkMetersPerMinute', 80], ['DetourFactor', 1.3],
  ['MatchDayWindowHoursBefore', 6], ['MatchDayWindowHoursAfter', 4], ['SessionDays', 30],
  ['LocalTagOptions', ['proper_boozer', 'tourist_trap', 'whisky_bar_real_list', 'locals_favourite', 'hidden_gem', 'great_guinness']],
  ['MatchDayTagOptions', ['ticket_only', 'queue_risk', 'cash_only', 'away_fans_welcome', 'shows_live_rugby', 'good_overflow', 'closes_early_on_matchday']]
];

// Section 4.4. [Category, key, label]. Weight 1, Active TRUE, SortOrder = position.
var CRITERIA_DEFAULTS = [
  ['Pub', 'guinness_temp', 'Guinness temperature'], ['Pub', 'guinness_head', 'Guinness head'],
  ['Pub', 'guinness_taste', 'Guinness taste'], ['Pub', 'whiskey_selection', 'Whisky selection'],
  ['Pub', 'ambiance', 'Ambiance'], ['Pub', 'noise', 'Noise comfort'], ['Pub', 'music', 'Music'],
  ['Pub', 'rugby_friendliness', 'Rugby-friendliness'], ['Pub', 'value', 'Value'], ['Pub', 'service', 'Service'],
  ['Restaurant', 'food', 'Food'], ['Restaurant', 'service', 'Service'], ['Restaurant', 'value', 'Value'],
  ['Restaurant', 'ambiance', 'Ambiance'], ['Restaurant', 'noise', 'Noise comfort'],
  ['Cocktails', 'drinks', 'Drinks'], ['Cocktails', 'ambiance', 'Ambiance'], ['Cocktails', 'service', 'Service'],
  ['Cocktails', 'value', 'Value'], ['Cocktails', 'music', 'Music'],
  ['Grab_and_Go', 'food', 'Food'], ['Grab_and_Go', 'speed', 'Speed'], ['Grab_and_Go', 'value', 'Value'],
  ['Grab_and_Go', 'walkability', 'Walkable between pubs'],
  ['Whisky_Bar', 'whiskey_selection', 'Selection'], ['Whisky_Bar', 'knowledge', 'Staff knowledge'],
  ['Whisky_Bar', 'ambiance', 'Ambiance'], ['Whisky_Bar', 'value', 'Value'],
  ['Sight', 'worth_the_time', 'Worth the time'], ['Sight', 'crowds', 'Crowd comfort'], ['Sight', 'value', 'Value'],
  ['Sight', 'duration_fit', 'Fits our schedule'],
  ['Tasting', 'quality', 'Quality'], ['Tasting', 'host', 'Host'], ['Tasting', 'value', 'Value'],
  ['Tasting', 'worth_the_time', 'Worth the time']
];

// Section 14 Edinburgh starter list. [Name, Category, Area, LocalTags, MatchDayTags, HoursNote, Notes]
// Coordinates are deliberately blank; Phase 6 geocodes them on import.
var SEED_EDINBURGH = [
  ['Murrayfield Stadium', 'Anchor', 'Murrayfield', '', '', '', 'Ground. Set as the trip venue'],
  ['Haymarket Station', 'Anchor', 'Haymarket', '', '', '', 'Rail and tram hub on the route to the ground'],
  ['Edinburgh Waverley', 'Anchor', 'City Centre', '', '', '', 'Main station. Check last trains and trams for the night'],
  ["Ryrie's Bar", 'Pub', 'Haymarket', '', 'queue_risk,shows_live_rugby', '', 'Traditional pub next to Haymarket on the walk to the ground'],
  ['The Roseburn Bar', 'Pub', 'Roseburn', '', 'queue_risk,shows_live_rugby', '', 'Near the ground; expect crowds on match days'],
  ['The Athletic Arms (Diggers)', 'Pub', 'Gorgie', 'proper_boozer,locals_favourite', 'queue_risk', '', 'Famous local; pies and a pint. Football-heavy area so check fixtures'],
  ['Sheep Heid Inn', 'Pub', 'Duddingston', 'proper_boozer,hidden_gem', '', '', "Historic pub near Arthur's Seat; good for an unhurried day"],
  ['The Oxford Bar', 'Pub', 'New Town', 'proper_boozer,locals_favourite', '', 'Check opening hours', 'Small and old-school; space is tight'],
  ['Bennets Bar', 'Pub', 'Tollcross', 'proper_boozer,locals_favourite', '', '', 'Victorian interior and a good whisky back-bar'],
  ["Kay's Bar", 'Pub', 'New Town', 'proper_boozer,hidden_gem', '', '', 'Tiny and cosy; very limited space'],
  ["Sandy Bell's", 'Pub', 'Old Town', 'proper_boozer,locals_favourite', '', '', 'Folk music sessions; check what is on'],
  ['Café Royal Circle Bar', 'Pub', 'New Town', '', '', '', 'Ornate Victorian bar; known for oysters and ales'],
  ['The Bow Bar', 'Whisky_Bar', 'Old Town', 'whisky_bar_real_list,proper_boozer', 'queue_risk', '', 'Large whisky range and cask ales; small and busy'],
  ['Teuchters Landing', 'Pub', 'Leith', 'locals_favourite', '', '', 'Waterfront in Leith; good for a pre- or post-match wander'],
  ["Malone's Irish Bar", 'Pub', 'Central', 'great_guinness', 'queue_risk', '', 'Irish bar to test the Guinness; confirm location and opening hours'],
  ["Finnegan's Wake", 'Pub', 'Old Town', 'great_guinness', 'queue_risk', '', 'Irish bar near the Old Town; confirm'],
  ['The Scotch Whisky Experience', 'Tasting', 'Royal Mile', 'tourist_trap', '', 'Book ahead', 'Structured whisky tour and tasting; check tour times against kickoff'],
  ['Holyrood Distillery', 'Tasting', 'Holyrood', '', '', 'Book ahead', 'Distillery tour'],
  ['Bramble', 'Cocktails', 'New Town', '', '', '', 'Basement cocktail bar'],
  ['Panda & Sons', 'Cocktails', 'New Town', 'hidden_gem', '', '', 'Speakeasy-style; look for the barber shop entrance'],
  ['Mums Great Comfort Food', 'Restaurant', 'Old Town', '', '', '', 'Hearty sit-down food; good for a food stop'],
  ['Dishoom Edinburgh', 'Restaurant', 'New Town', '', 'queue_risk', '', 'Often has a queue; plan ahead'],
  ['The Fishmarket Newhaven', 'Restaurant', 'Newhaven', '', '', '', 'Seafood and fish and chips by the harbour'],
  ['Oink', 'Grab_and_Go', 'Old Town', '', '', '', 'Hog roast rolls; easy between pubs'],
  ["Mary's Milk Bar", 'Grab_and_Go', 'Grassmarket', '', '', '', 'Ice cream stop in the Grassmarket'],
  ['Edinburgh Castle', 'Sight', 'Old Town', 'tourist_trap', '', 'Book ahead', 'Allow 2-3 hours; best on a non-match day'],
  ["Arthur's Seat", 'Sight', 'Holyrood Park', '', '', '', 'Allow 1.5-2 hours; check the weather and daylight'],
  ['Greyfriars Kirkyard', 'Sight', 'Old Town', '', '', '', 'Short walk; free'],
  ['Calton Hill', 'Sight', 'City Centre', '', '', '', 'Short climb; good city views']
];

var PLACES_CACHE_SECONDS = 25;

// ---------------------------------------------------------------- setup

/**
 * Run from the Apps Script editor (not exposed to the API). Safe to run again:
 * creates missing tabs, adds missing header columns, applies plain-text format,
 * and fills Criteria / Settings / Seed defaults without overwriting your edits.
 */
function initSpreadsheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var log = [];
  Object.keys(SCHEMA).forEach(function (name) {
    var headers = SCHEMA[name].headers;
    var sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
      sh.setFrozenRows(1);
      log.push('Created tab ' + name);
    } else {
      var existing = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String);
      var missing = headers.filter(function (h) { return existing.indexOf(h) === -1; });
      if (missing.length) {
        var start = existing.filter(String).length + 1;
        sh.getRange(1, start, 1, missing.length).setValues([missing]).setFontWeight('bold');
        log.push('Added columns to ' + name + ': ' + missing.join(', '));
      }
    }
    textFormat_(sh, Math.max(headers.length, sh.getLastColumn()));
    delete MEMO_[name];
  });

  withLock_(function () {
    if (!table_('Criteria').rows.length) {
      appendRecords_('Criteria', CRITERIA_DEFAULTS.map(function (c, i) {
        return { Category: c[0], CriterionKey: c[1], Label: c[2], Weight: 1, Active: true, SortOrder: i + 1 };
      }));
      log.push('Added ' + CRITERIA_DEFAULTS.length + ' default criteria');
    }

    var haveKeys = table_('Settings').rows.map(function (r) { return r.Key; });
    var newSettings = SETTINGS_DEFAULTS.filter(function (d) { return haveKeys.indexOf(d[0]) === -1; })
      .map(function (d) { return { Key: d[0], Value: settingToCell_(d[1]) }; });
    if (newSettings.length) {
      appendRecords_('Settings', newSettings);
      log.push('Added settings: ' + newSettings.map(function (s) { return s.Key; }).join(', '));
    }

    var hasEdinburgh = table_('Seed').rows.some(function (r) { return r.City === 'Edinburgh'; });
    if (!hasEdinburgh) {
      appendRecords_('Seed', SEED_EDINBURGH.map(function (s) {
        return {
          City: 'Edinburgh', Name: s[0], Category: s[1], Area: s[2], Lat: null, Lng: null,
          GoogleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(s[0] + ', ' + s[2] + ', Edinburgh'),
          LocalTags: s[3], MatchDayTags: s[4], HoursNote: s[5], Notes: s[6], LastVerified: '', VerifyFlag: 'Yes'
        };
      }));
      log.push('Added ' + SEED_EDINBURGH.length + ' Edinburgh seed rows');
    }
  });

  log.push('initSpreadsheet done.');
  Logger.log(log.join('\n'));
  return log;
}

/** Plain-text format for whole columns, so future rows are text too. */
function textFormat_(sh, columnCount) {
  sh.getRange('A:' + columnLetter_(columnCount)).setNumberFormat('@');
}

function columnLetter_(n) {
  var s = '';
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

// ---------------------------------------------------------------- generic table access

// Per-execution memo, so one request reads each tab at most once.
var MEMO_ = {};

/** Read a whole tab once: { sheet, headers, rows: [{...values, __row}] }. */
function table_(name) {
  if (MEMO_[name]) return MEMO_[name];
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) throw appError_('SERVER_ERROR', 'Missing tab "' + name + '". Run initSpreadsheet() in the Apps Script editor.');
  var values = sh.getDataRange().getValues();
  var headers = (values.shift() || []).map(String);
  var rows = [];
  values.forEach(function (r, i) {
    if (r.every(function (v) { return v === '' || v === null; })) return; // skip blank rows
    var o = { __row: i + 2 };
    headers.forEach(function (h, j) { if (h) o[h] = fromCell_(name, h, r[j]); });
    rows.push(o);
  });
  MEMO_[name] = { sheet: sh, headers: headers, rows: rows };
  return MEMO_[name];
}

function fromCell_(tab, header, v) {
  var type = (SCHEMA[tab] && SCHEMA[tab].types[header]) || 'str';
  if (v instanceof Date) v = v.toISOString();
  if (type === 'num') return v === '' || v === null ? null : (isFinite(Number(v)) ? Number(v) : null);
  if (type === 'bool') return v === true || String(v).toUpperCase() === 'TRUE';
  if (type === 'json') {
    if (v === '' || v === null) return null;
    try { return JSON.parse(String(v)); } catch (e) { return null; }
  }
  return v === null || v === undefined ? '' : String(v);
}

function toCell_(tab, header, v) {
  var type = (SCHEMA[tab] && SCHEMA[tab].types[header]) || 'str';
  if (v === null || v === undefined || v === '') return '';
  if (type === 'num') return String(Number(v));
  if (type === 'bool') return v ? 'TRUE' : 'FALSE';
  if (type === 'json') return JSON.stringify(v);
  var s = String(v);
  // Stop user text being run as a spreadsheet formula. The leading apostrophe is hidden by Sheets.
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function appendRecords_(name, records) {
  if (!records.length) return;
  var t = table_(name);
  var rows = records.map(function (rec) { return t.headers.map(function (h) { return toCell_(name, h, rec[h]); }); });
  t.sheet.getRange(t.sheet.getLastRow() + 1, 1, rows.length, t.headers.length).setValues(rows);
  delete MEMO_[name];
}

function updateRecord_(name, rec) {
  var t = table_(name);
  var row = t.headers.map(function (h) { return toCell_(name, h, rec[h]); });
  t.sheet.getRange(rec.__row, 1, 1, t.headers.length).setValues([row]);
  delete MEMO_[name];
}

/** Delete every row matching predicate (bottom-up so row numbers stay valid). */
function deleteRecords_(name, predicate) {
  var t = table_(name);
  var doomed = t.rows.filter(predicate).map(function (r) { return r.__row; }).sort(function (a, b) { return b - a; });
  doomed.forEach(function (n) { t.sheet.deleteRow(n); });
  delete MEMO_[name];
  return doomed.length;
}

/** Re-read tabs inside a lock, so a write never works from data read before another write. */
function fresh_() {
  for (var i = 0; i < arguments.length; i++) delete MEMO_[arguments[i]];
}

// ---------------------------------------------------------------- validation helpers

var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function email_(v, field) {
  var s = str_(v, 254, true, field || 'Email').toLowerCase();
  if (!EMAIL_RE.test(s)) throw appError_('VALIDATION', (field || 'Email') + ' is not a valid email address.');
  return s;
}

function oneOf_(v, list, field, required) {
  var s = str_(v, 40, required, field);
  if (!s) return '';
  if (list.indexOf(s) === -1) throw appError_('VALIDATION', field + ' must be one of: ' + list.join(', ') + '.');
  return s;
}

/** Optional YYYY-MM-DD. */
function date_(v, field) {
  var s = str_(v, 10, false, field);
  if (!s) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s + 'T00:00:00Z'))) {
    throw appError_('VALIDATION', field + ' must be a date like 2026-12-05.');
  }
  return s;
}

/** Optional date-time; stored as ISO 8601 UTC. */
function dateTime_(v, field) {
  var s = str_(v, 40, false, field);
  if (!s) return '';
  var t = Date.parse(s);
  if (isNaN(t)) throw appError_('VALIDATION', field + ' must be a date and time.');
  return new Date(t).toISOString();
}

/** Optional lat/lng pair: both or neither. Returns { lat, lng } with nulls when absent. */
function latLng_(lat, lng, field) {
  var noLat = lat === undefined || lat === null || lat === '';
  var noLng = lng === undefined || lng === null || lng === '';
  if (noLat && noLng) return { lat: null, lng: null };
  if (noLat || noLng) throw appError_('VALIDATION', (field || 'Location') + ' needs both latitude and longitude.');
  return { lat: num_(lat, -90, 90, (field || 'Location') + ' latitude'), lng: num_(lng, -180, 180, (field || 'Location') + ' longitude') };
}

/** Tags: array or comma text -> "a,b" of lowercase word tags. */
function tags_(v, field) {
  var list = Array.isArray(v) ? v : String(v || '').split(',');
  var out = [];
  list.forEach(function (t) {
    var s = String(t).trim().toLowerCase();
    if (!s) return;
    if (!/^[a-z0-9_]{1,40}$/.test(s)) throw appError_('VALIDATION', field + ': "' + s.slice(0, 40) + '" is not a valid tag (letters, numbers and _ only).');
    if (out.indexOf(s) === -1) out.push(s);
  });
  if (out.length > 15) throw appError_('VALIDATION', field + ': too many tags.');
  return out.join(',');
}

function mapsUrl_(v) {
  var s = str_(v, 1000, false, 'Google Maps link');
  if (!s) return '';
  if (!MAPS_HOST_RE.test(s)) throw appError_('VALIDATION', 'Google Maps link must be a google.com/maps or maps.app.goo.gl link.');
  return s;
}

function bool_(v) { return v === true || v === 'true' || v === 'TRUE'; }

function has_(obj, key) { return obj && Object.prototype.hasOwnProperty.call(obj, key); }

// ---------------------------------------------------------------- access control

/** App owners (ALLOWED_EMAILS script property) can always sign in and change Settings. */
function isAppOwner_(email) {
  var raw = PropertiesService.getScriptProperties().getProperty('ALLOWED_EMAILS') || '';
  return raw.split(',').map(function (s) { return s.trim().toLowerCase(); }).indexOf(String(email).toLowerCase()) !== -1;
}

/** May this Google account sign in at all? App owners, plus anyone who is a member of a trip. */
function isKnownUser_(email) {
  var e = String(email).toLowerCase();
  return isAppOwner_(e) || table_('Members').rows.some(function (m) { return m.Email.toLowerCase() === e; });
}

/** Role ('Owner' / 'Member') of caller in a trip, or null. */
function memberRole_(email, tripId) {
  var e = String(email).toLowerCase();
  for (var i = 0, rows = table_('Members').rows; i < rows.length; i++) {
    if (rows[i].TripID === tripId && rows[i].Email.toLowerCase() === e) return rows[i].Role || 'Member';
  }
  return null;
}

/** Throw NOT_A_MEMBER unless caller belongs to the trip. Unknown trips look the same, so IDs leak nothing. */
function requireMember_(caller, tripId) {
  var id = str_(tripId, 60, true, 'tripId');
  var role = memberRole_(caller.email, id);
  if (!role) throw appError_('NOT_A_MEMBER', 'You are not a member of this trip.');
  return role;
}

function requireTripOwner_(caller, tripId) {
  if (requireMember_(caller, tripId) !== 'Owner') throw appError_('OWNER_ONLY', 'Only the trip owner can do that.');
}

function requireAppOwner_(caller) {
  if (!isAppOwner_(caller.email)) throw appError_('OWNER_ONLY', 'Only the app owner can change settings.');
}

// ---------------------------------------------------------------- sessions (used by Auth.gs)

function sessionCreate_(rec) {
  withLock_(function () {
    fresh_('Sessions');
    var now = Date.now();
    deleteRecords_('Sessions', function (r) { return new Date(r.ExpiresAt).getTime() < now; });
    appendRecords_('Sessions', [rec]);
  });
}

function sessionFind_(hash) {
  var rows = table_('Sessions').rows;
  for (var i = 0; i < rows.length; i++) if (rows[i].TokenHash === hash) return rows[i];
  return null;
}

function sessionDelete_(hash) {
  withLock_(function () {
    fresh_('Sessions');
    deleteRecords_('Sessions', function (r) { return r.TokenHash === hash; });
  });
}

// ---------------------------------------------------------------- settings

function settingToCell_(v) { return Array.isArray(v) ? v.join(',') : String(v); }

/** Read Settings with types restored from SETTINGS_DEFAULTS. Unknown keys come back as text. */
function readSettings_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('settings');
  if (hit) return JSON.parse(hit);
  var out = {};
  SETTINGS_DEFAULTS.forEach(function (d) { out[d[0]] = d[1]; });
  table_('Settings').rows.forEach(function (r) {
    var def = SETTINGS_DEFAULTS.filter(function (d) { return d[0] === r.Key; })[0];
    out[r.Key] = def ? parseSetting_(def[1], r.Value) : r.Value;
  });
  cache.put('settings', JSON.stringify(out), 60);
  return out;
}

function parseSetting_(example, raw) {
  if (typeof example === 'number') return isFinite(Number(raw)) && raw !== '' ? Number(raw) : example;
  if (typeof example === 'boolean') return String(raw).toUpperCase() === 'TRUE';
  if (Array.isArray(example)) return String(raw).split(',').map(function (s) { return s.trim(); }).filter(String);
  return String(raw);
}

/** Action: any signed-in user. */
function getSettings(caller) {
  return readSettings_();
}

// Allowed range for each numeric setting, so a typo cannot break the app
// (e.g. RefreshSeconds 1 would flood the server; DetourFactor 0 would make every walk 0 min).
var SETTING_RANGES = {
  ScoreRed: [1, 99], ScoreAmber: [1, 99], ScoreLightGreen: [1, 100], SplitThreshold: [1, 100],
  NearbyDefaultMinutes: [1, 60], RefreshSeconds: [10, 300], PacingFoodNudgeDrinks: [1, 20], PacingWindDownHour: [0, 23],
  WalkMetersPerMinute: [30, 150], DetourFactor: [1, 3], MatchDayWindowHoursBefore: [0, 24], MatchDayWindowHoursAfter: [0, 24],
  SessionDays: [1, 365]
};

/** Check and normalise settings changes. Returns { key: cellText }. Throws VALIDATION. */
function validateSettings_(values) {
  var updates = {};
  SETTINGS_DEFAULTS.forEach(function (d) {
    var key = d[0];
    if (!has_(values, key)) return;
    var v = values[key];
    if (typeof d[1] === 'number') {
      var r = SETTING_RANGES[key] || [0, 100000];
      updates[key] = String(num_(v, r[0], r[1], key + ' (' + r[0] + '-' + r[1] + ')'));
    } else if (typeof d[1] === 'boolean') {
      updates[key] = bool_(v) ? 'TRUE' : 'FALSE';
    } else if (Array.isArray(d[1])) {
      updates[key] = tags_(v, key);
    } else if (key === 'Currency') {
      var c = str_(v, 3, true, 'Currency').toUpperCase();
      if (!/^[A-Z]{3}$/.test(c)) throw appError_('VALIDATION', 'Currency must be a 3-letter code like GBP or EUR.');
      updates[key] = c;
    } else {
      updates[key] = str_(v, 20, true, key);
    }
  });
  // The colour bands must go up in order.
  var cur = readSettings_();
  var pick = function (k) { return has_(updates, k) ? Number(updates[k]) : cur[k]; };
  if (!(pick('ScoreRed') < pick('ScoreAmber') && pick('ScoreAmber') < pick('ScoreLightGreen'))) {
    throw appError_('VALIDATION', 'Score bands must go up: red < amber < light green.');
  }
  return updates;
}

/** Action: app owner only. Only known keys; values are range-checked. */
function saveSettings(caller, values) {
  requireAppOwner_(caller);
  var updates = validateSettings_(values || {});
  withLock_(function () {
    fresh_('Settings');
    var rows = table_('Settings').rows;
    Object.keys(updates).forEach(function (k) {
      var row = rows.filter(function (r) { return r.Key === k; })[0];
      if (row) { row.Value = updates[k]; updateRecord_('Settings', row); }
      else appendRecords_('Settings', [{ Key: k, Value: updates[k] }]);
    });
  });
  CacheService.getScriptCache().remove('settings');
  bumpSettingsVersion_();
  return readSettings_();
}

/** Settings and questions are shared by every trip: one version tells phones to reload them. */
function bumpSettingsVersion_() {
  PropertiesService.getScriptProperties().setProperty('ver:settings', new Date().toISOString() + '-' + Utilities.getUuid().slice(0, 8));
}

// ---------------------------------------------------------------- trips and members

function tripOut_(r) {
  return {
    tripId: r.TripID, city: r.City, startDate: r.StartDate, endDate: r.EndDate, fixture: r.Fixture,
    kickoffIso: r.KickoffISO, venueName: r.VenueName, venueLat: r.VenueLat, venueLng: r.VenueLng,
    lodgingName: r.LodgingName, lodgingLat: r.LodgingLat, lodgingLng: r.LodgingLng,
    createdBy: r.CreatedBy, createdAt: r.CreatedAt
  };
}

function memberOut_(m) {
  return { email: m.Email, displayName: m.DisplayName, role: m.Role, addedAt: m.AddedAt };
}

function tripMembers_(tripId) {
  return table_('Members').rows.filter(function (m) { return m.TripID === tripId; });
}

/** Validate trip fields present in d and write them onto rec (Sheet names). */
function applyTripFields_(rec, d, isCreate) {
  if (isCreate || has_(d, 'city')) rec.City = str_(d.city, 80, true, 'City');
  if (has_(d, 'startDate')) rec.StartDate = date_(d.startDate, 'Start date');
  if (has_(d, 'endDate')) rec.EndDate = date_(d.endDate, 'End date');
  if (rec.StartDate && rec.EndDate && rec.EndDate < rec.StartDate) throw appError_('VALIDATION', 'End date is before the start date.');
  if (has_(d, 'fixture')) rec.Fixture = str_(d.fixture, 120, false, 'Fixture');
  if (has_(d, 'kickoffIso')) rec.KickoffISO = dateTime_(d.kickoffIso, 'Kickoff');
  if (has_(d, 'venueName')) rec.VenueName = str_(d.venueName, 120, false, 'Venue');
  if (has_(d, 'venueLat') || has_(d, 'venueLng')) {
    var v = latLng_(d.venueLat, d.venueLng, 'Venue'); rec.VenueLat = v.lat; rec.VenueLng = v.lng;
  }
  if (has_(d, 'lodgingName')) rec.LodgingName = str_(d.lodgingName, 120, false, 'Lodging');
  if (has_(d, 'lodgingLat') || has_(d, 'lodgingLng')) {
    var l = latLng_(d.lodgingLat, d.lodgingLng, 'Lodging'); rec.LodgingLat = l.lat; rec.LodgingLng = l.lng;
  }
}

/** Action: trips the caller belongs to, newest first. */
function getMyTrips(caller) {
  var e = caller.email.toLowerCase();
  var mine = table_('Members').rows.filter(function (m) { return m.Email.toLowerCase() === e; });
  var trips = table_('Trips').rows;
  return mine.map(function (m) {
    var t = trips.filter(function (r) { return r.TripID === m.TripID; })[0];
    if (!t) return null;
    var out = tripOut_(t);
    out.myRole = m.Role;
    out.memberCount = tripMembers_(t.TripID).length;
    return out;
  }).filter(Boolean).sort(function (a, b) {
    return String(b.startDate || b.createdAt).localeCompare(String(a.startDate || a.createdAt));
  });
}

/** Action: one trip with its members. */
function getTrip(caller, payload) {
  var role = requireMember_(caller, payload.tripId);
  var t = table_('Trips').rows.filter(function (r) { return r.TripID === payload.tripId; })[0];
  if (!t) throw appError_('NOT_FOUND', 'Trip not found.');
  var out = tripOut_(t);
  out.myRole = role;
  out.members = tripMembers_(t.TripID).map(memberOut_);
  return out;
}

/** Action: create a trip; the caller becomes its Owner. */
function createTrip(caller, d) {
  var now = new Date().toISOString();
  var rec = { TripID: Utilities.getUuid(), CreatedBy: caller.email, CreatedAt: now };
  applyTripFields_(rec, d || {}, true);
  withLock_(function () {
    appendRecords_('Trips', [rec]);
    appendRecords_('Members', [{ TripID: rec.TripID, Email: caller.email, DisplayName: caller.displayName || caller.email.split('@')[0], Role: 'Owner', AddedAt: now }]);
  });
  return getTrip(caller, { tripId: rec.TripID });
}

/** Action: trip owner edits trip details (only the fields sent are changed). */
function updateTrip(caller, d) {
  requireTripOwner_(caller, d.tripId);
  withLock_(function () {
    fresh_('Trips');
    var rec = table_('Trips').rows.filter(function (r) { return r.TripID === d.tripId; })[0];
    if (!rec) throw appError_('NOT_FOUND', 'Trip not found.');
    applyTripFields_(rec, d, false);
    updateRecord_('Trips', rec);
  });
  bumpTripVersion_(d.tripId);
  return getTrip(caller, { tripId: d.tripId });
}

/** Action: trip owner adds a member by Google email. */
function addMember(caller, payload) {
  requireTripOwner_(caller, payload.tripId);
  var email = email_(payload.email);
  var name = str_(payload.displayName || email.split('@')[0], 60, true, 'Display name');
  withLock_(function () {
    fresh_('Members');
    if (memberRole_(email, payload.tripId)) throw appError_('VALIDATION', email + ' is already a member of this trip.');
    appendRecords_('Members', [{ TripID: payload.tripId, Email: email, DisplayName: name, Role: 'Member', AddedAt: new Date().toISOString() }]);
  });
  bumpTripVersion_(payload.tripId);
  return tripMembers_(payload.tripId).map(memberOut_);
}

// ---------------------------------------------------------------- places

function placeOut_(r) {
  return {
    placeId: r.PlaceID, tripId: r.TripID, name: r.Name, category: r.Category, area: r.Area, address: r.Address,
    lat: r.Lat, lng: r.Lng, coordSource: r.CoordSource, coordConfirmed: r.CoordConfirmed,
    googleMapsUrl: r.GoogleMapsUrl, source: r.Source, desireToTry: r.DesireToTry || {},
    localTags: r.LocalTags ? r.LocalTags.split(',') : [], matchDayTags: r.MatchDayTags ? r.MatchDayTags.split(',') : [],
    hoursNote: r.HoursNote, notes: r.Notes, lastVerified: r.LastVerified,
    addedBy: r.AddedBy, createdAt: r.CreatedAt, updatedAt: r.UpdatedAt
  };
}

/** Validate place fields present in p and write them onto rec (Sheet names). */
function applyPlaceFields_(rec, p, isCreate) {
  if (isCreate || has_(p, 'name')) rec.Name = str_(p.name, 120, true, 'Name');
  if (isCreate || has_(p, 'category')) rec.Category = oneOf_(p.category, PLACE_CATEGORIES, 'Category', true);
  if (has_(p, 'area')) rec.Area = str_(p.area, 60, false, 'Area');
  if (has_(p, 'address')) rec.Address = str_(p.address, 200, false, 'Address');
  if (has_(p, 'lat') || has_(p, 'lng')) {
    var c = latLng_(p.lat, p.lng, 'Place'); rec.Lat = c.lat; rec.Lng = c.lng;
  }
  if (has_(p, 'coordSource')) rec.CoordSource = oneOf_(p.coordSource, COORD_SOURCES, 'Coordinate source', false);
  if (has_(p, 'coordConfirmed')) rec.CoordConfirmed = bool_(p.coordConfirmed);
  if (has_(p, 'googleMapsUrl')) rec.GoogleMapsUrl = mapsUrl_(p.googleMapsUrl);
  if (has_(p, 'localTags')) rec.LocalTags = tags_(p.localTags, 'Local tags');
  if (has_(p, 'matchDayTags')) rec.MatchDayTags = tags_(p.matchDayTags, 'Match-day tags');
  if (has_(p, 'hoursNote')) rec.HoursNote = str_(p.hoursNote, 200, false, 'Hours note');
  if (has_(p, 'notes')) rec.Notes = str_(p.notes, 1000, false, 'Notes');
  if (has_(p, 'lastVerified')) rec.LastVerified = date_(p.lastVerified, 'Last verified');
  // A place without coordinates cannot be confirmed.
  if (rec.Lat === null || rec.Lat === undefined || rec.Lat === '') rec.CoordConfirmed = false;
}

/** Now, but always later than `previous`, so a stale-edit check can never be fooled by equal times. */
function newerTimestamp_(previous) {
  var now = Date.now();
  var prev = Date.parse(previous);
  return new Date(isNaN(prev) || now > prev ? now : prev + 1).toISOString();
}

/**
 * Call after ANY write that changes what a trip's members see. Clears the
 * places cache and bumps the trip's version, which poll() hands to phones so
 * they know to reload (section 7, live sync).
 */
function invalidatePlaces_(tripId) {
  CacheService.getScriptCache().remove('places:' + tripId);
  bumpTripVersion_(tripId);
}

/** A new random version string for the trip, kept in Script Properties (survives cache eviction). */
function bumpTripVersion_(tripId) {
  PropertiesService.getScriptProperties().setProperty('ver:' + tripId, new Date().toISOString() + '-' + Utilities.getUuid().slice(0, 8));
}

function tripVersion_(tripId) {
  return PropertiesService.getScriptProperties().getProperty('ver:' + tripId) || 'none';
}

/**
 * Action: all places in a trip, plus derived fields (never stored):
 *   status        'Want' | 'Been' | 'Skipped'   (section 5.2)
 *   personScores  latest score per member         (section 4.2)
 *   blendedScore  mean of personScores, or null
 *   split         true if two scores differ by >= SplitThreshold
 */
function getPlaces(caller, payload) {
  var tripId = str_(payload.tripId, 60, true, 'tripId');
  requireMember_(caller, tripId);

  var cache = CacheService.getScriptCache();
  var hit = cache.get('places:' + tripId);
  if (hit) return JSON.parse(hit);

  var settings = readSettings_();
  var names = {};
  tripMembers_(tripId).forEach(function (m) { names[m.Email.toLowerCase()] = m.DisplayName; });

  // Latest rating per user per place: later VisitTimestamp wins, then later CreatedAt.
  var latest = {}; // placeId -> email -> rating row
  table_('Ratings').rows.forEach(function (r) {
    if (r.TripID !== tripId) return;
    var byUser = latest[r.PlaceID] = latest[r.PlaceID] || {};
    var e = r.UserEmail.toLowerCase();
    var prev = byUser[e];
    var key = String(r.VisitTimestamp) + '|' + String(r.CreatedAt);
    if (!prev || key > String(prev.VisitTimestamp) + '|' + String(prev.CreatedAt)) byUser[e] = r;
  });

  var arrived = {}, skipped = {};
  var undone = undoneIds_(tripId);
  table_('CheckIns').rows.forEach(function (c) {
    if (c.TripID !== tripId || !c.PlaceID || undone[c.CheckInID]) return;
    if (c.Type === 'ARRIVE') arrived[c.PlaceID] = true;
    if (c.Type === 'SKIP') skipped[c.PlaceID] = true;
  });

  var out = table_('Places').rows.filter(function (r) { return r.TripID === tripId; }).map(function (r) {
    var p = placeOut_(r);
    var ratings = latest[r.PlaceID] || {};
    p.personScores = Object.keys(ratings).map(function (e) {
      var rt = ratings[e];
      return {
        email: e, displayName: names[e] || e.split('@')[0], score: rt.PersonScore, wouldReturn: rt.WouldReturn,
        pintPrice: rt.PintPrice, notes: rt.Notes, visitTimestamp: rt.VisitTimestamp, ratingId: rt.RatingID
      };
    });
    var scores = p.personScores.map(function (s) { return s.score; }).filter(function (s) { return s !== null; });
    p.blendedScore = scores.length ? Math.round(scores.reduce(function (a, b) { return a + b; }, 0) / scores.length) : null;
    p.split = scores.length >= 2 && (Math.max.apply(null, scores) - Math.min.apply(null, scores)) >= settings.SplitThreshold;
    var hasRating = p.personScores.length > 0;
    p.status = arrived[r.PlaceID] || hasRating ? 'Been' : (skipped[r.PlaceID] ? 'Skipped' : 'Want');
    return p;
  });

  var json = JSON.stringify(out);
  if (json.length < 90000) cache.put('places:' + tripId, json, PLACES_CACHE_SECONDS); // CacheService limit is 100 KB
  return out;
}

/** Action: add a place you found yourself (Source=Own). */
function savePlace(caller, p) {
  var tripId = str_(p.tripId, 60, true, 'tripId');
  requireMember_(caller, tripId);
  var now = new Date().toISOString();
  var rec = {
    PlaceID: Utilities.getUuid(), TripID: tripId, Source: 'Own', DesireToTry: {}, Lat: null, Lng: null, CoordConfirmed: false,
    AddedBy: caller.email, CreatedAt: now, UpdatedAt: now
  };
  applyPlaceFields_(rec, p, true);
  if (!rec.CoordSource && rec.Lat !== null) rec.CoordSource = 'Manual';
  withLock_(function () { appendRecords_('Places', [rec]); });
  invalidatePlaces_(tripId);
  return placeOut_(rec);
}

/**
 * Action: edit a place. Only the fields sent are changed.
 * Send expectedUpdatedAt (the updatedAt you loaded) to avoid overwriting a
 * change your mate made in the meantime: if it differs you get STALE plus the latest copy.
 * DesireToTry is per person and is not edited here (Phase 3).
 */
function updatePlace(caller, p) {
  var placeId = str_(p.placeId, 60, true, 'placeId');
  var saved;
  withLock_(function () {
    fresh_('Places');
    var rec = table_('Places').rows.filter(function (r) { return r.PlaceID === placeId; })[0];
    if (!rec) throw appError_('NOT_FOUND', 'Place not found.');
    requireMember_(caller, rec.TripID);
    if (p.expectedUpdatedAt && p.expectedUpdatedAt !== rec.UpdatedAt) {
      throw appError_('STALE', 'Someone else changed this place. Here is the latest version.', { latest: placeOut_(rec) });
    }
    applyPlaceFields_(rec, p, false);
    rec.UpdatedAt = newerTimestamp_(rec.UpdatedAt);
    updateRecord_('Places', rec);
    saved = rec;
  });
  invalidatePlaces_(saved.TripID);
  return placeOut_(saved);
}

// ---------------------------------------------------------------- criteria and ratings

var WOULD_RETURN = ['Yes', 'No', 'Maybe'];
var CRITERIA_CACHE_SECONDS = 300;

/** Active criteria, grouped by category and sorted: { Pub: [{ key, label, weight }], ... } */
function activeCriteria_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('criteria');
  if (hit) return JSON.parse(hit);
  var out = {};
  table_('Criteria').rows
    .filter(function (c) { return c.Active && c.CriterionKey; })
    .sort(function (a, b) { return (a.SortOrder || 0) - (b.SortOrder || 0); })
    .forEach(function (c) {
      (out[c.Category] = out[c.Category] || []).push({
        key: c.CriterionKey, label: c.Label || c.CriterionKey, weight: c.Weight === null ? 1 : c.Weight
      });
    });
  cache.put('criteria', JSON.stringify(out), CRITERIA_CACHE_SECONDS);
  return out;
}

/**
 * Action: the rating form's questions. Payload { category } for one category,
 * or {} for all of them (the app loads them all once at start-up).
 */
function getCriteria(caller, payload) {
  var all = activeCriteria_();
  if (payload && payload.category) return all[oneOf_(payload.category, PLACE_CATEGORIES, 'Category', true)] || [];
  return all;
}

/**
 * Section 4.2: weighted average of the answered criteria (1-4), converted to 0-100.
 * Skipped (null) criteria and zero weights are left out. All skipped -> null.
 */
function personScore_(scores, criteria) {
  var sum = 0, weights = 0;
  criteria.forEach(function (c) {
    var v = scores[c.key];
    if (v === null || v === undefined || !(c.weight > 0)) return;
    sum += v * c.weight;
    weights += c.weight;
  });
  if (!weights) return null;
  return Math.round(((sum / weights - 1) / 3) * 100);
}

function ratingOut_(r, names) {
  return {
    ratingId: r.RatingID, placeId: r.PlaceID, email: r.UserEmail,
    displayName: (names && names[r.UserEmail.toLowerCase()]) || r.UserEmail.split('@')[0],
    visitTimestamp: r.VisitTimestamp, scores: r.ScoresJSON || {}, personScore: r.PersonScore,
    wouldReturn: r.WouldReturn, pintPrice: r.PintPrice, notes: r.Notes, createdAt: r.CreatedAt
  };
}

/**
 * Action: save my rating of a place. Always appends a row (two people never
 * overwrite each other). To correct a rating, send the visitTimestamp of the
 * visit being corrected: the newer row for that visit wins. Leave it out for
 * a new visit (now).
 * Payload { placeId, scores: { key: 1-4 | null }, wouldReturn?, pintPrice?, notes?, visitTimestamp? }
 */
function saveRating(caller, r) {
  var placeId = str_(r.placeId, 60, true, 'placeId');
  var place = table_('Places').rows.filter(function (p) { return p.PlaceID === placeId; })[0];
  if (!place) throw appError_('NOT_FOUND', 'Place not found.');
  requireMember_(caller, place.TripID);
  if (place.Category === 'Anchor') throw appError_('VALIDATION', 'Landmarks (stadium, stations, lodging) are not rated.');

  var criteria = activeCriteria_()[place.Category] || [];
  var allowed = criteria.map(function (c) { return c.key; });
  var input = r.scores && typeof r.scores === 'object' ? r.scores : {};
  var scores = {};
  Object.keys(input).forEach(function (k) {
    if (allowed.indexOf(k) === -1) throw appError_('VALIDATION', 'Unknown question "' + String(k).slice(0, 40) + '" for ' + place.Category + '.');
    var v = input[k];
    scores[k] = v === null || v === '' || v === undefined ? null : num_(v, 1, 4, 'Score for ' + k);
    if (scores[k] !== null && Math.round(scores[k]) !== scores[k]) throw appError_('VALIDATION', 'Scores are whole numbers 1-4.');
  });
  allowed.forEach(function (k) { if (!has_(scores, k)) scores[k] = null; }); // unanswered = skip

  var wouldReturn = oneOf_(r.wouldReturn, WOULD_RETURN, 'Would return', false);
  var pint = r.pintPrice === undefined || r.pintPrice === null || r.pintPrice === '' ? null : num_(r.pintPrice, 0, 100, 'Pint price');
  if (pint !== null && place.Category !== 'Pub') pint = null; // section 4.2: pubs only
  var now = new Date().toISOString();
  var rec = {
    RatingID: clientId_(r.ratingId) || Utilities.getUuid(), PlaceID: placeId, TripID: place.TripID, UserEmail: caller.email.toLowerCase(),
    VisitTimestamp: r.visitTimestamp ? dateTime_(r.visitTimestamp, 'Visit time') : now,
    ScoresJSON: scores, PersonScore: personScore_(scores, criteria), WouldReturn: wouldReturn,
    PintPrice: pint === null ? null : Math.round(pint * 100) / 100,
    Notes: str_(r.notes, 1000, false, 'Notes'), CreatedAt: now
  };
  var existing = null;
  withLock_(function () {
    fresh_('Ratings');
    existing = table_('Ratings').rows.filter(function (x) { return x.RatingID === rec.RatingID; })[0] || null; // resent from offline
    if (!existing) appendRecords_('Ratings', [rec]);
  });
  if (existing) return ratingOut_(existing, null);
  invalidatePlaces_(place.TripID);
  return ratingOut_(rec, null);
}

/** Action: every rating row for a place (all visits, all members), newest first. */
function getRatings(caller, payload) {
  var placeId = str_(payload.placeId, 60, true, 'placeId');
  var place = table_('Places').rows.filter(function (p) { return p.PlaceID === placeId; })[0];
  if (!place) throw appError_('NOT_FOUND', 'Place not found.');
  requireMember_(caller, place.TripID);
  var names = {};
  tripMembers_(place.TripID).forEach(function (m) { names[m.Email.toLowerCase()] = m.DisplayName; });
  return table_('Ratings').rows.filter(function (r) { return r.PlaceID === placeId; })
    .sort(function (a, b) { return String(b.VisitTimestamp + b.CreatedAt).localeCompare(String(a.VisitTimestamp + a.CreatedAt)); })
    .map(function (r) { return ratingOut_(r, names); });
}

/**
 * Action: set (1-4) or clear (null) MY "desire to try" for a place (section 4.5).
 * Only the caller's own entry in the DesireToTry map changes, under the lock.
 */
function setDesireToTry(caller, payload) {
  var placeId = str_(payload.placeId, 60, true, 'placeId');
  var v = payload.value === null || payload.value === '' || payload.value === undefined ? null : num_(payload.value, 1, 4, 'Desire to try');
  if (v !== null && Math.round(v) !== v) throw appError_('VALIDATION', 'Desire to try is a whole number 1-4.');
  var saved;
  withLock_(function () {
    fresh_('Places');
    var rec = table_('Places').rows.filter(function (p) { return p.PlaceID === placeId; })[0];
    if (!rec) throw appError_('NOT_FOUND', 'Place not found.');
    requireMember_(caller, rec.TripID);
    var map = rec.DesireToTry && typeof rec.DesireToTry === 'object' ? rec.DesireToTry : {};
    if (v === null) delete map[caller.email.toLowerCase()];
    else map[caller.email.toLowerCase()] = v;
    rec.DesireToTry = map;
    // Not a content edit, so UpdatedAt (the stale-edit guard) is left alone.
    updateRecord_('Places', rec);
    saved = rec;
  });
  invalidatePlaces_(saved.TripID);
  return { placeId: placeId, desireToTry: saved.DesireToTry };
}

// ---------------------------------------------------------------- check-ins and live sync

// Section 5.1 types, plus UNDO (Value = the CheckInID being undone) so a mis-tap
// can be corrected without ever editing or deleting a row (append-only).
var CHECKIN_TYPES = ['ARRIVE', 'LEAVE', 'PINT', 'WHISKY', 'OTHER_DRINK', 'FOOD', 'MOOD', 'SKIP', 'UNDO'];
var MOODS = ['Fresh', 'Warming up', 'Feeling it', 'Time to eat', 'Winding down'];
var NEEDS_PLACE = ['ARRIVE', 'LEAVE', 'SKIP'];

/** { checkInId: true } for every check-in in the trip that has been undone. */
function undoneIds_(tripId) {
  var out = {};
  table_('CheckIns').rows.forEach(function (c) {
    if (c.TripID === tripId && c.Type === 'UNDO' && c.Value) out[c.Value] = true;
  });
  return out;
}

function checkInOut_(c) {
  return {
    checkInId: c.CheckInID, tripId: c.TripID, email: c.UserEmail, placeId: c.PlaceID || '', type: c.Type,
    value: c.Value || '', timestamp: c.Timestamp, lat: c.Lat, lng: c.Lng
  };
}

/**
 * Action: append one check-in (section 5.1, append-only).
 * Payload { tripId, type, placeId?, value?, lat?, lng? }
 *   ARRIVE / LEAVE / SKIP need a placeId. MOOD needs a value from MOODS.
 *   PINT / WHISKY / OTHER_DRINK / FOOD may carry the place you are at.
 *   UNDO: value = the CheckInID of one of YOUR check-ins to cancel.
 */
function addCheckIn(caller, c) {
  var tripId = str_(c.tripId, 60, true, 'tripId');
  requireMember_(caller, tripId);
  var type = oneOf_(c.type, CHECKIN_TYPES, 'Check-in type', true);
  var placeId = str_(c.placeId, 60, false, 'placeId');
  if (NEEDS_PLACE.indexOf(type) !== -1 && !placeId) throw appError_('VALIDATION', 'Pick a place for this check-in.');
  if (placeId && !table_('Places').rows.some(function (p) { return p.PlaceID === placeId && p.TripID === tripId; })) {
    throw appError_('NOT_FOUND', 'That place is not in this trip.');
  }
  var value = '';
  if (type === 'MOOD') value = oneOf_(c.value, MOODS, 'Mood', true);
  if (type === 'UNDO') {
    value = str_(c.value, 60, true, 'Check-in to undo');
    var target = table_('CheckIns').rows.filter(function (r) { return r.CheckInID === value && r.TripID === tripId; })[0];
    if (!target) throw appError_('NOT_FOUND', 'Nothing to undo.');
    if (target.UserEmail.toLowerCase() !== caller.email.toLowerCase()) throw appError_('VALIDATION', 'You can only undo your own check-ins.');
    if (target.Type === 'UNDO') throw appError_('VALIDATION', 'An undo cannot be undone.');
    if (undoneIds_(tripId)[value]) throw appError_('VALIDATION', 'That was already undone.');
    placeId = target.PlaceID || '';
  }
  var pos = latLng_(c.lat, c.lng, 'Your location');
  var rec = {
    CheckInID: clientId_(c.checkInId) || Utilities.getUuid(), TripID: tripId, UserEmail: caller.email.toLowerCase(), PlaceID: placeId,
    Type: type, Value: value, Timestamp: tapTime_(c.timestamp), Lat: pos.lat, Lng: pos.lng
  };
  var existing = null;
  withLock_(function () {
    // Offline mode: a phone may send the same check-in again (it could not tell the first try
    // arrived). Same ID = same check-in, so it is stored once.
    fresh_('CheckIns');
    existing = table_('CheckIns').rows.filter(function (r) { return r.CheckInID === rec.CheckInID; })[0] || null;
    if (!existing) appendRecords_('CheckIns', [rec]);
  });
  if (existing) {
    if (existing.UserEmail.toLowerCase() !== rec.UserEmail || existing.TripID !== tripId) throw appError_('VALIDATION', 'That check-in ID is already used.');
    return checkInOut_(existing);
  }
  invalidatePlaces_(tripId); // status (Been / Skipped) may change
  return checkInOut_(rec);
}

/** A phone-made ID (offline mode) if it looks like a UUID, else ''. */
function clientId_(v) {
  var s = String(v || '').toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s) ? s : '';
}

/**
 * When it happened: the phone's tap time if it is recent (a drink logged offline is
 * sent later but still counts at the time it was tapped), otherwise now.
 */
function tapTime_(v) {
  var t = Date.parse(v);
  var now = Date.now();
  return !isNaN(t) && t > now - 24 * 3600e3 && t < now + 5 * 60e3 ? new Date(t).toISOString() : new Date(now).toISOString();
}

/** Action: the trip's check-ins at or after sinceIso (all of them when it is blank), oldest first. */
function getCheckIns(caller, payload) {
  var tripId = str_(payload.tripId, 60, true, 'tripId');
  requireMember_(caller, tripId);
  var since = payload.sinceIso ? dateTime_(payload.sinceIso, 'since') : '';
  return table_('CheckIns').rows
    // >= (not >): rows saved in the same millisecond are not missed; phones drop ones they already hold by ID.
    .filter(function (c) { return c.TripID === tripId && (!since || String(c.Timestamp) >= since); })
    .sort(function (a, b) { return String(a.Timestamp).localeCompare(String(b.Timestamp)); })
    .map(checkInOut_);
}

/**
 * Action: one cheap call per refresh (every RefreshSeconds while the app is open).
 * Returns the trip's version (changes after any write, so the phone knows to reload
 * places) and the check-ins since sinceIso (for the drink tally and moods).
 */
function poll(caller, payload) {
  var tripId = str_(payload.tripId, 60, true, 'tripId');
  requireMember_(caller, tripId);
  return {
    version: tripVersion_(tripId),
    // Changes when an app owner saves Settings or rating questions, so the other phone reloads them.
    settingsVersion: PropertiesService.getScriptProperties().getProperty('ver:settings') || 'none',
    checkIns: getCheckIns(caller, payload),
    serverTime: new Date().toISOString()
  };
}

// ---------------------------------------------------------------- routes (section 5.1, Phase 5)
//
// Each route is stored as rows in the Routes tab: one "header" row (StopOrder 0,
// no PlaceID) that holds the name, then one row per stop (StopOrder 1..n). Every
// row of a route carries the same UpdatedAt. A save rewrites all of the route's
// rows under the lock, and is refused (STALE_ROUTE, with the latest copy) if the
// route changed since the phone loaded it, so two people never overwrite each other.

var MAX_ROUTE_STOPS = 30;

function routeRows_(routeId) {
  return table_('Routes').rows.filter(function (r) { return r.RouteID === routeId; });
}

/** Build { routeId, tripId, name, updatedAt, updatedBy, stops: [...] } from a route's rows. */
function routeOut_(rows) {
  if (!rows.length) return null;
  var header = rows.filter(function (r) { return !r.PlaceID; })[0] || rows[0];
  var stops = rows.filter(function (r) { return r.PlaceID; })
    .sort(function (a, b) { return (a.StopOrder || 0) - (b.StopOrder || 0); })
    .map(function (r) {
      return { placeId: r.PlaceID, plannedArrival: r.PlannedArrival || '', note: r.StopNote || '', visited: !!r.Visited };
    });
  return {
    routeId: header.RouteID, tripId: header.TripID, name: header.RouteName, updatedAt: header.UpdatedAt,
    updatedBy: header.UpdatedBy, stops: stops
  };
}

/** Find a route and check the caller belongs to its trip. Returns its rows. */
function requireRoute_(caller, routeId) {
  var id = str_(routeId, 60, true, 'routeId');
  var rows = routeRows_(id);
  if (!rows.length) throw appError_('NOT_FOUND', 'That route no longer exists.');
  requireMember_(caller, rows[0].TripID);
  return rows;
}

/** Action: every route in the trip (small: a handful of routes, up to 30 stops each). */
function getRoutes(caller, payload) {
  var tripId = str_(payload.tripId, 60, true, 'tripId');
  requireMember_(caller, tripId);
  var byId = {};
  table_('Routes').rows.forEach(function (r) {
    if (r.TripID === tripId) (byId[r.RouteID] = byId[r.RouteID] || []).push(r);
  });
  return Object.keys(byId).map(function (id) { return routeOut_(byId[id]); })
    .sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
}

/** Action: one route. Payload { routeId } (tripId is accepted but not needed). */
function getRoute(caller, payload) {
  return routeOut_(requireRoute_(caller, payload.routeId));
}

/** Action: a new, empty route. Payload { tripId, name }. */
function createRoute(caller, payload) {
  var tripId = str_(payload.tripId, 60, true, 'tripId');
  requireMember_(caller, tripId);
  var name = str_(payload.name || 'Route', 60, true, 'Route name');
  var rec = {
    RouteID: Utilities.getUuid(), TripID: tripId, RouteName: name, StopOrder: 0, PlaceID: '',
    PlannedArrival: '', StopNote: '', Visited: false, UpdatedBy: caller.email, UpdatedAt: new Date().toISOString()
  };
  withLock_(function () { appendRecords_('Routes', [rec]); });
  bumpTripVersion_(tripId);
  return routeOut_([rec]);
}

/**
 * Action: replace a route's stops (and optionally its name), under the lock.
 * Payload { routeId, stops: [{ placeId, plannedArrival?, note?, visited? }], expectedUpdatedAt, name? }
 * expectedUpdatedAt must match the route's current UpdatedAt; if not, nothing is
 * saved and the error STALE_ROUTE carries { latest } so the phone can redo its change on top.
 */
function saveRouteStops(caller, payload) {
  var routeId = str_(payload.routeId, 60, true, 'routeId');
  if (!Array.isArray(payload.stops)) throw appError_('VALIDATION', 'Stops must be a list.');
  if (payload.stops.length > MAX_ROUTE_STOPS) throw appError_('VALIDATION', 'A route can have at most ' + MAX_ROUTE_STOPS + ' stops.');
  var expected = str_(payload.expectedUpdatedAt, 40, true, 'expectedUpdatedAt');
  var saved;
  withLock_(function () {
    fresh_('Routes');
    var rows = requireRoute_(caller, routeId);
    var current = routeOut_(rows);
    if (current.updatedAt !== expected) {
      throw appError_('STALE_ROUTE', 'Your mate changed this route a moment ago.', { latest: current });
    }
    var tripId = current.tripId;
    var placeIds = {};
    table_('Places').rows.forEach(function (p) { if (p.TripID === tripId) placeIds[p.PlaceID] = true; });
    var seen = {};
    var stops = payload.stops.map(function (s) {
      var pid = str_(s && s.placeId, 60, true, 'Stop place');
      if (!placeIds[pid]) throw appError_('VALIDATION', 'A stop is not a place in this trip.');
      if (seen[pid]) throw appError_('VALIDATION', 'A place can only be on a route once.');
      seen[pid] = true;
      return {
        placeId: pid, plannedArrival: s.plannedArrival ? dateTime_(s.plannedArrival, 'Planned arrival') : '',
        note: str_(s.note, 200, false, 'Stop note'), visited: bool_(s.visited)
      };
    });
    var name = has_(payload, 'name') ? str_(payload.name, 60, true, 'Route name') : current.name;
    var now = newerTimestamp_(current.updatedAt);
    var base = { RouteID: routeId, TripID: tripId, RouteName: name, UpdatedBy: caller.email, UpdatedAt: now };
    var records = [Object.assign({}, base, { StopOrder: 0, PlaceID: '', PlannedArrival: '', StopNote: '', Visited: false })]
      .concat(stops.map(function (s, i) {
        return Object.assign({}, base, { StopOrder: i + 1, PlaceID: s.placeId, PlannedArrival: s.plannedArrival, StopNote: s.note, Visited: s.visited });
      }));
    deleteRecords_('Routes', function (r) { return r.RouteID === routeId; });
    appendRecords_('Routes', records);
    saved = routeOut_(records);
  });
  bumpTripVersion_(saved.tripId);
  return saved;
}

/** Action: delete a route (any trip member). Payload { routeId }. */
function deleteRoute(caller, payload) {
  var tripId;
  withLock_(function () {
    fresh_('Routes');
    var rows = requireRoute_(caller, payload.routeId);
    tripId = rows[0].TripID;
    deleteRecords_('Routes', function (r) { return r.RouteID === rows[0].RouteID; });
  });
  bumpTripVersion_(tripId);
  return { deleted: true };
}

// ---------------------------------------------------------------- Phase 6: members, criteria editing, imports

/** Action: trip owner removes a member (not an owner). Their ratings and check-ins stay. */
function removeMember(caller, payload) {
  requireTripOwner_(caller, payload.tripId);
  var email = email_(payload.email);
  withLock_(function () {
    fresh_('Members');
    var role = memberRole_(email, payload.tripId);
    if (!role) throw appError_('NOT_FOUND', email + ' is not a member of this trip.');
    if (role === 'Owner') throw appError_('VALIDATION', 'The trip owner cannot be removed.');
    deleteRecords_('Members', function (m) { return m.TripID === payload.tripId && m.Email.toLowerCase() === email; });
  });
  bumpTripVersion_(payload.tripId);
  return tripMembers_(payload.tripId).map(memberOut_);
}

/** All criteria (active and hidden) for the Settings editor: { Pub: [{ key, label, weight, active }], ... } */
function allCriteria_() {
  var out = {};
  table_('Criteria').rows.filter(function (c) { return c.CriterionKey; })
    .sort(function (a, b) { return (a.SortOrder || 0) - (b.SortOrder || 0); })
    .forEach(function (c) {
      (out[c.Category] = out[c.Category] || []).push({ key: c.CriterionKey, label: c.Label, weight: c.Weight === null ? 1 : c.Weight, active: !!c.Active });
    });
  return out;
}

/** Action: the Settings editor's view of the questions, including hidden ones. Any member may look. */
function getAllCriteria(caller) {
  return allCriteria_();
}

/** "Staff knowledge" -> "staff_knowledge"; made unique against taken keys. */
function criterionKey_(label, taken) {
  var base = String(label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'question';
  var key = base, n = 2;
  while (taken[key]) key = base + '_' + (n++);
  return key;
}

/**
 * Check one category's question list. Existing keys are kept (ratings are stored
 * by key); new questions get a key made from the label. Questions are hidden
 * (active=false), never deleted, so old ratings keep their meaning.
 */
function normalizeCriteria_(category, items, existing) {
  if (!Array.isArray(items) || !items.length) throw appError_('VALIDATION', 'A category needs at least one question.');
  if (items.length > 20) throw appError_('VALIDATION', 'At most 20 questions per category.');
  var known = {};
  (existing || []).forEach(function (c) { known[c.key] = true; });
  var taken = {};
  var out = items.map(function (it) {
    var label = str_(it.label, 60, true, 'Question');
    var key = it.key && known[it.key] && !taken[it.key] ? it.key : criterionKey_(label, Object.assign({}, known, taken));
    taken[key] = true;
    return { key: key, label: label, weight: num_(it.weight === undefined || it.weight === '' ? 1 : it.weight, 0, 10, 'Weight for ' + label), active: it.active === undefined ? true : bool_(it.active) };
  });
  // Anything missing from the list is kept, hidden.
  (existing || []).forEach(function (c) { if (!taken[c.key]) out.push({ key: c.key, label: c.label, weight: c.weight, active: false }); });
  if (!out.some(function (c) { return c.active; })) throw appError_('VALIDATION', 'Keep at least one question switched on.');
  return out;
}

/** Action: app owner replaces one category's questions. Payload { category, items: [{ key?, label, weight, active }] } */
function saveCriteria(caller, payload) {
  requireAppOwner_(caller);
  var category = oneOf_(payload.category, PLACE_CATEGORIES.filter(function (c) { return c !== 'Anchor'; }), 'Category', true);
  withLock_(function () {
    fresh_('Criteria');
    var list = normalizeCriteria_(category, payload.items, allCriteria_()[category]);
    var base = table_('Criteria').rows.reduce(function (m, r) { return Math.max(m, r.SortOrder || 0); }, 0);
    deleteRecords_('Criteria', function (r) { return r.Category === category; });
    appendRecords_('Criteria', list.map(function (c, i) {
      return { Category: category, CriterionKey: c.key, Label: c.label, Weight: c.weight, Active: c.active, SortOrder: base + i + 1 };
    }));
  });
  CacheService.getScriptCache().remove('criteria');
  bumpSettingsVersion_();
  return allCriteria_()[category];
}

/** Action: the cities in the Seed tab, with how many places each has. */
function getSeedCities(caller) {
  var counts = {};
  table_('Seed').rows.forEach(function (r) { if (r.City) counts[r.City] = (counts[r.City] || 0) + 1; });
  return Object.keys(counts).sort().map(function (c) { return { city: c, count: counts[c] }; });
}

/** A rough box around a city (from one geocode), to keep look-ups in the right place. Null if not found. */
function cityBounds_(city) {
  try {
    var c = geocodePlace_(city);
    if (!c) return null;
    return { swLat: c.lat - 0.12, swLng: c.lng - 0.2, neLat: c.lat + 0.12, neLng: c.lng + 0.2 };
  } catch (e) { return null; }
}

/** Geocode, but never throw: returns null when nothing (or a quota error) comes back. */
function tryGeocode_(query, bounds, state) {
  if (state.quotaHit) return null;
  try { return geocodePlace_(query, bounds); }
  catch (e) { if (e.appCode === 'QUOTA') state.quotaHit = true; return null; }
}

var CATEGORY_ALIASES = {
  pub: 'Pub', pubs: 'Pub', bar: 'Pub', restaurant: 'Restaurant', restaurants: 'Restaurant', food: 'Restaurant',
  cocktails: 'Cocktails', cocktail: 'Cocktails', cocktailbar: 'Cocktails', grabandgo: 'Grab_and_Go', grabgo: 'Grab_and_Go', takeaway: 'Grab_and_Go',
  whiskybar: 'Whisky_Bar', whiskeybar: 'Whisky_Bar', whisky: 'Whisky_Bar', whiskey: 'Whisky_Bar', sight: 'Sight', sights: 'Sight',
  tasting: 'Tasting', tastings: 'Tasting', anchor: 'Anchor', landmark: 'Anchor', station: 'Anchor'
};

function categoryFrom_(text) {
  return CATEGORY_ALIASES[String(text || '').toLowerCase().replace(/[^a-z]/g, '')] || null;
}

/**
 * Shared by both imports: turn candidate rows into Places records, skipping names
 * already in the trip, geocoding rows with no coordinates. Long-running (one
 * Maps look-up per row), so the geocoding happens before the lock is taken.
 */
function importRows_(caller, tripId, rows, source) {
  var trip = table_('Trips').rows.filter(function (t) { return t.TripID === tripId; })[0];
  var city = trip ? trip.City : '';
  var bounds = city ? cityBounds_(city) : null;
  var state = { quotaHit: false };
  var have = {};
  table_('Places').rows.forEach(function (p) { if (p.TripID === tripId) have[p.Name.toLowerCase()] = true; });
  var now = new Date().toISOString();
  var out = { records: [], skipped: [], unmatched: [], geocoded: 0 };

  rows.forEach(function (r) {
    if (have[r.name.toLowerCase()]) { out.skipped.push({ name: r.name, reason: 'already in this trip' }); return; }
    have[r.name.toLowerCase()] = true;
    var lat = r.lat, lng = r.lng, coordSource = source === 'Seed' ? 'Seed' : 'Manual', confirmed = source !== 'Seed', address = r.address || '';
    if (lat === null) {
      var q = [r.address || r.name, r.address ? '' : r.area, city].filter(String).join(', ');
      var g = tryGeocode_(q, bounds, state);
      if (g) {
        lat = g.lat; lng = g.lng; address = address || g.formattedAddress; out.geocoded++;
        coordSource = source === 'Seed' ? 'Seed' : 'Geocoded';
      } else {
        out.unmatched.push(r.name);
      }
      confirmed = false; // a person checks every looked-up pin
    }
    out.records.push({
      PlaceID: Utilities.getUuid(), TripID: tripId, Name: r.name, Category: r.category, Area: r.area || '', Address: address,
      Lat: lat, Lng: lng, CoordSource: lat === null ? '' : coordSource, CoordConfirmed: lat === null ? false : confirmed,
      GoogleMapsUrl: r.googleMapsUrl || '', Source: source, DesireToTry: {}, LocalTags: r.localTags || '', MatchDayTags: r.matchDayTags || '',
      HoursNote: r.hoursNote || '', Notes: r.notes || '', LastVerified: r.lastVerified || '', AddedBy: caller.email, CreatedAt: now, UpdatedAt: now
    });
  });
  if (state.quotaHit) out.quotaNote = 'Google\'s daily look-up limit was reached; places without a pin can be set by hand.';
  return out;
}

/** Validate an imported row's optional fields without failing the whole import. */
function cleanImportRow_(r) {
  var safe = function (fn) { try { return fn(); } catch (e) { return ''; } };
  return {
    name: r.name, category: r.category, area: safe(function () { return str_(r.area, 60, false); }),
    address: safe(function () { return str_(r.address, 200, false); }),
    lat: r.lat, lng: r.lng,
    googleMapsUrl: safe(function () { return mapsUrl_(r.googleMapsUrl); }),
    localTags: safe(function () { return tags_(r.localTags, 'Local tags'); }),
    matchDayTags: safe(function () { return tags_(r.matchDayTags, 'Match-day tags'); }),
    hoursNote: safe(function () { return str_(r.hoursNote, 200, false); }),
    notes: safe(function () { return str_(r.notes, 1000, false); }),
    lastVerified: safe(function () { return date_(r.lastVerified, 'Last verified'); })
  };
}

/**
 * Action: copy a city's Seed rows into the trip (Source=Seed, CoordConfirmed=FALSE),
 * geocoding rows without coordinates. If the trip has no venue yet, the seed's
 * Anchor marked "trip venue" becomes the venue. Payload { tripId, city }.
 * Returns { added, skipped: [{ name, reason }], unmatched: [names], geocoded, venueSet }.
 */
function importSeed(caller, payload) {
  var tripId = str_(payload.tripId, 60, true, 'tripId');
  requireMember_(caller, tripId);
  var city = str_(payload.city, 80, true, 'City');
  var seed = table_('Seed').rows.filter(function (r) { return String(r.City).toLowerCase() === city.toLowerCase(); });
  if (!seed.length) throw appError_('NOT_FOUND', 'No seed list for ' + city + '.');
  var rows = [];
  var skipped = [];
  seed.forEach(function (s) {
    var category = PLACE_CATEGORIES.indexOf(s.Category) !== -1 ? s.Category : categoryFrom_(s.Category);
    if (!s.Name || !category) { skipped.push({ name: s.Name || '(no name)', reason: 'unknown category "' + s.Category + '"' }); return; }
    var row = cleanImportRow_({
      name: String(s.Name).slice(0, 120), category: category, area: s.Area, googleMapsUrl: s.GoogleMapsUrl,
      localTags: s.LocalTags, matchDayTags: s.MatchDayTags, hoursNote: s.HoursNote, notes: s.Notes, lastVerified: s.LastVerified
    });
    row.lat = s.Lat; row.lng = s.Lat === null ? null : s.Lng;
    row.venue = /trip venue/i.test(String(s.Notes || ''));
    rows.push(row);
  });
  var res = importRows_(caller, tripId, rows, 'Seed');
  var venueSet = null;
  withLock_(function () {
    fresh_('Places', 'Trips');
    // Re-check names inside the lock, in case someone imported at the same moment.
    var have = {};
    table_('Places').rows.forEach(function (p) { if (p.TripID === tripId) have[p.Name.toLowerCase()] = true; });
    var fresh = res.records.filter(function (r) { if (have[r.Name.toLowerCase()]) { res.skipped.push({ name: r.Name, reason: 'already in this trip' }); return false; } return true; });
    appendRecords_('Places', fresh);
    res.records = fresh;
    var trip = table_('Trips').rows.filter(function (t) { return t.TripID === tripId; })[0];
    var venueRow = rows.filter(function (r) { return r.venue; })[0];
    var venueRec = venueRow && fresh.filter(function (r) { return r.Name === venueRow.name && r.Lat !== null; })[0];
    if (trip && trip.VenueLat === null && venueRec) {
      trip.VenueName = trip.VenueName || venueRec.Name;
      trip.VenueLat = venueRec.Lat; trip.VenueLng = venueRec.Lng;
      updateRecord_('Trips', trip);
      venueSet = venueRec.Name;
    }
  });
  invalidatePlaces_(tripId);
  return { added: res.records.length, skipped: skipped.concat(res.skipped), unmatched: res.unmatched, geocoded: res.geocoded, venueSet: venueSet, note: res.quotaNote || '' };
}

/** Minimal CSV parser: commas, "quoted, fields", "" for a quote, CRLF or LF. Returns rows of strings. */
function parseCsv_(text) {
  var rows = [], row = [], field = '', i = 0, q = false;
  var t = String(text).replace(/^﻿/, '');
  while (i < t.length) {
    var ch = t[i];
    if (q) {
      if (ch === '"' && t[i + 1] === '"') { field += '"'; i += 2; continue; }
      if (ch === '"') { q = false; i++; continue; }
      field += ch; i++; continue;
    }
    if (ch === '"') { q = true; i++; continue; }
    if (ch === ',') { row.push(field); field = ''; i++; continue; }
    if (ch === '\r') { i++; continue; }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += ch; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(function (r) { return r.some(function (c) { return String(c).trim() !== ''; }); });
}

var CSV_COLUMNS = {
  name: 'name', placename: 'name', category: 'category', type: 'category', area: 'area', neighbourhood: 'area', neighborhood: 'area',
  address: 'address', lat: 'lat', latitude: 'lat', lng: 'lng', lon: 'lng', long: 'lng', longitude: 'lng',
  googlemapsurl: 'googleMapsUrl', mapsurl: 'googleMapsUrl', googlemaps: 'googleMapsUrl', link: 'googleMapsUrl', url: 'googleMapsUrl',
  localtags: 'localTags', tags: 'localTags', matchdaytags: 'matchDayTags', hoursnote: 'hoursNote', hours: 'hoursNote', notes: 'notes', note: 'notes'
};

/**
 * Action: bulk-add places from CSV text (Source=Own). Needs a header row with at
 * least Name and Category. Rows with a problem are skipped and reported; the rest
 * are added. Blank coordinates are looked up. Payload { tripId, csvText }.
 */
function importCsv(caller, payload) {
  var tripId = str_(payload.tripId, 60, true, 'tripId');
  requireMember_(caller, tripId);
  var text = str_(payload.csvText, 150000, true, 'CSV');
  var grid = parseCsv_(text);
  if (grid.length < 2) throw appError_('VALIDATION', 'The CSV needs a header row and at least one place.');
  if (grid.length > 201) throw appError_('VALIDATION', 'At most 200 places per import.');
  var cols = grid[0].map(function (h) { return CSV_COLUMNS[String(h).toLowerCase().replace(/[^a-z]/g, '')] || null; });
  if (cols.indexOf('name') === -1 || cols.indexOf('category') === -1) {
    throw appError_('VALIDATION', 'The first row must name the columns, including Name and Category.');
  }
  var rows = [], skipped = [];
  grid.slice(1).forEach(function (cells, i) {
    var raw = {};
    cols.forEach(function (c, j) { if (c) raw[c] = String(cells[j] === undefined ? '' : cells[j]).trim(); });
    var rowNo = i + 2;
    if (!raw.name) { skipped.push({ name: 'Row ' + rowNo, reason: 'no name' }); return; }
    var category = categoryFrom_(raw.category);
    if (!category) { skipped.push({ name: raw.name, reason: 'unknown category "' + (raw.category || '') + '" (row ' + rowNo + ')' }); return; }
    var lat = null, lng = null;
    if (raw.lat || raw.lng) {
      try { var c = latLng_(raw.lat, raw.lng, 'Row ' + rowNo); lat = c.lat; lng = c.lng; }
      catch (e) { skipped.push({ name: raw.name, reason: e.message }); return; }
    }
    var row = cleanImportRow_(Object.assign({}, raw, { name: raw.name.slice(0, 120), category: category }));
    row.lat = lat; row.lng = lng;
    rows.push(row);
  });
  var res = importRows_(caller, tripId, rows, 'Own');
  withLock_(function () {
    fresh_('Places');
    var have = {};
    table_('Places').rows.forEach(function (p) { if (p.TripID === tripId) have[p.Name.toLowerCase()] = true; });
    var fresh = res.records.filter(function (r) { if (have[r.Name.toLowerCase()]) { res.skipped.push({ name: r.Name, reason: 'already in this trip' }); return false; } return true; });
    appendRecords_('Places', fresh);
    res.records = fresh;
  });
  invalidatePlaces_(tripId);
  return { added: res.records.length, skipped: skipped.concat(res.skipped), unmatched: res.unmatched, geocoded: res.geocoded, note: res.quotaNote || '' };
}

// ---------------------------------------------------------------- v1.1: trip recap ("best of")

// Criterion groups for "best of" awards. A place's group score is the average of
// every member's latest answers to those questions (1-4).
var RECAP_AWARDS = [
  { id: 'guinness', title: 'Best Guinness', keys: ['guinness_temp', 'guinness_head', 'guinness_taste'] },
  { id: 'whisky', title: 'Best whisky selection', keys: ['whiskey_selection', 'knowledge'] },
  { id: 'food', title: 'Best food', keys: ['food'] },
  { id: 'ambiance', title: 'Best atmosphere', keys: ['ambiance'] },
  { id: 'value', title: 'Best value', keys: ['value'] },
  { id: 'music', title: 'Best music', keys: ['music'] },
  { id: 'rugby', title: 'Most rugby-friendly', keys: ['rugby_friendliness'] }
];

/**
 * Action (v1.1): a trip's "best of" recap, worked out from places, ratings and
 * check-ins (nothing is stored). Payload { tripId }.
 */
function getTripRecap(caller, payload) {
  var tripId = str_(payload.tripId, 60, true, 'tripId');
  requireMember_(caller, tripId);
  var trip = table_('Trips').rows.filter(function (t) { return t.TripID === tripId; })[0];
  var names = {};
  tripMembers_(tripId).forEach(function (m) { names[m.Email.toLowerCase()] = m.DisplayName; });
  var places = getPlaces(caller, { tripId: tripId });
  var byId = {};
  places.forEach(function (p) { byId[p.placeId] = p; });

  // Latest rating row per person per place (same rule as getPlaces).
  var latest = {};
  table_('Ratings').rows.forEach(function (r) {
    if (r.TripID !== tripId || !byId[r.PlaceID]) return;
    var k = r.PlaceID + '|' + r.UserEmail.toLowerCase();
    var prev = latest[k];
    if (!prev || String(r.VisitTimestamp) + '|' + r.CreatedAt > String(prev.VisitTimestamp) + '|' + prev.CreatedAt) latest[k] = r;
  });
  var rows = Object.keys(latest).map(function (k) { return latest[k]; });

  var rated = places.filter(function (p) { return p.blendedScore !== null; });
  var top = rated.slice().sort(function (a, b) { return b.blendedScore - a.blendedScore || a.name.localeCompare(b.name); });
  var brief = function (p) { return { placeId: p.placeId, name: p.name, category: p.category, score: p.blendedScore }; };

  var awards = RECAP_AWARDS.map(function (aw) {
    var sums = {};
    rows.forEach(function (r) {
      var s = r.ScoresJSON || {};
      aw.keys.forEach(function (key) {
        if (s[key] === null || s[key] === undefined) return;
        var e = sums[r.PlaceID] = sums[r.PlaceID] || { sum: 0, n: 0 };
        e.sum += Number(s[key]); e.n++;
      });
    });
    var best = null;
    Object.keys(sums).forEach(function (id) {
      var avg = sums[id].sum / sums[id].n;
      if (!best || avg > best.avg || (avg === best.avg && sums[id].n > best.n)) best = { placeId: id, avg: avg, n: sums[id].n };
    });
    return best ? { id: aw.id, title: aw.title, place: byId[best.placeId].name, average: Math.round(best.avg * 10) / 10 } : null;
  }).filter(Boolean);

  var pints = rows.filter(function (r) { return r.PintPrice !== null && r.PintPrice > 0; })
    .map(function (r) { return { place: byId[r.PlaceID].name, price: r.PintPrice }; })
    .sort(function (a, b) { return a.price - b.price; });

  var undone = undoneIds_(tripId);
  var people = {};
  Object.keys(names).forEach(function (e) { people[e] = { name: names[e], rated: 0, pints: 0, whiskies: 0, otherDrinks: 0, food: 0, favourite: null }; });
  rows.forEach(function (r) {
    var p = people[r.UserEmail.toLowerCase()];
    if (!p) return;
    p.rated++;
    if (r.PersonScore !== null && (!p.favourite || r.PersonScore > p.favourite.score)) p.favourite = { name: byId[r.PlaceID].name, score: r.PersonScore };
  });
  table_('CheckIns').rows.forEach(function (c) {
    if (c.TripID !== tripId || undone[c.CheckInID]) return;
    var p = people[c.UserEmail.toLowerCase()];
    if (!p) return;
    if (c.Type === 'PINT') p.pints++;
    if (c.Type === 'WHISKY') p.whiskies++;
    if (c.Type === 'OTHER_DRINK') p.otherDrinks++;
    if (c.Type === 'FOOD') p.food++;
  });

  var goBack = places.filter(function (p) {
    return p.personScores.length && p.personScores.every(function (s) { return s.wouldReturn === 'Yes'; });
  }).map(function (p) { return p.name; });

  return {
    trip: trip ? tripOut_(trip) : null,
    counts: {
      places: places.filter(function (p) { return p.category !== 'Anchor'; }).length,
      visited: places.filter(function (p) { return p.status === 'Been'; }).length,
      rated: rated.length,
      skipped: places.filter(function (p) { return p.status === 'Skipped'; }).length
    },
    top: top.slice(0, 5).map(brief),
    worst: top.length > 1 ? brief(top[top.length - 1]) : null,
    splits: places.filter(function (p) { return p.split; }).map(function (p) { return { name: p.name, scores: p.personScores.map(function (s) { return s.displayName + ' ' + s.score; }).join(' vs ') }; }),
    awards: awards,
    pints: pints.length ? { cheapest: pints[0], dearest: pints[pints.length - 1], average: Math.round(pints.reduce(function (a, x) { return a + x.price; }, 0) / pints.length * 100) / 100, count: pints.length } : null,
    goBack: goBack,
    people: Object.keys(people).map(function (e) { return people[e]; })
  };
}

// ---------------------------------------------------------------- test-only helper

/** Used only by Tests.gs to remove a test trip and everything in it. Not an API action. */
function deleteTripForTests_(tripId) {
  var n = 0;
  withLock_(function () {
    ['Places', 'Members', 'Ratings', 'CheckIns', 'Routes', 'Trips'].forEach(function (tab) {
      fresh_(tab);
      n += deleteRecords_(tab, function (r) { return r.TripID === tripId; });
    });
  });
  CacheService.getScriptCache().remove('places:' + tripId);
  PropertiesService.getScriptProperties().deleteProperty('ver:' + tripId);
  return n;
}
