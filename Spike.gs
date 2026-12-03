/**
 * Spike.gs: Phase 0 test actions only. Delete this file (and its entries in
 * ACTIONS in Code.gs) once the spike results are recorded.
 *
 * Run setupSpike() once from the Apps Script editor before deploying.
 */

var SPIKE_MARKERS_TAB = 'SpikeMarkers';
var SPIKE_LOG_TAB = 'SpikeLog';

// Rough box around Edinburgh, used to bias geocoding toward the right city.
var EDINBURGH_BOUNDS = { swLat: 55.88, swLng: -3.33, neLat: 55.99, neLng: -3.05 };

var SPIKE_PUBS = [
  'The Bow Bar, Victoria Street, Edinburgh',
  'The Oxford Bar, Young Street, Edinburgh',
  "Bennets Bar, Tollcross, Edinburgh",
  "Kay's Bar, Jamaica Street, Edinburgh",
  "Sandy Bell's, Forrest Road, Edinburgh"
];

/** Run once from the editor: creates Sessions, SpikeMarkers (20 test pins) and SpikeLog. */
function setupSpike() {
  getOrCreateSheet_(SESSIONS_TAB, SESSIONS_HEADERS);
  getOrCreateSheet_(SPIKE_LOG_TAB, ['RowID', 'Email', 'Batch', 'Seq', 'ClientTime', 'ServerTime']);

  var sh = getOrCreateSheet_(SPIKE_MARKERS_TAB, ['ID', 'Name', 'Category', 'Lat', 'Lng', 'Score']);
  if (sh.getLastRow() > 1) {
    Logger.log('SpikeMarkers already has rows; leaving them alone.');
    return;
  }

  // 20 made-up test pins spiralling out from the city centre. Not real places.
  // Scores cover every colour band, including unrated (blank) and one Anchor.
  var scores = ['', '', 5, 20, 34, 35, 45, 59, 60, 70, 79, 80, 90, 100, 12, 50, 65, 85, '', ''];
  var cats = ['Pub', 'Restaurant', 'Cocktails', 'Grab_and_Go', 'Whisky_Bar', 'Sight', 'Tasting'];
  var centre = { lat: 55.9500, lng: -3.1950 };
  var rows = [];
  for (var i = 0; i < 20; i++) {
    var angle = i * 2.39996; // golden angle in radians, spreads pins evenly
    var radiusKm = 0.25 + i * 0.09;
    var lat = centre.lat + (radiusKm / 111.32) * Math.cos(angle);
    var lng = centre.lng + (radiusKm / (111.32 * Math.cos(centre.lat * Math.PI / 180))) * Math.sin(angle);
    var isAnchor = i === 19;
    rows.push([
      Utilities.getUuid(),
      isAnchor ? 'Test anchor (lodging)' : 'Test pin ' + (i + 1),
      isAnchor ? 'Anchor' : cats[i % cats.length],
      Math.round(lat * 1e6) / 1e6,
      Math.round(lng * 1e6) / 1e6,
      isAnchor ? '' : scores[i]
    ]);
  }
  sh.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
  Logger.log('Spike tabs ready.');
}

/** (c) / S3: markers read from the Sheet. */
function spikeGetMarkers(caller) {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('spike:markers');
  if (hit) return JSON.parse(hit);
  var out = readRows_(SPIKE_MARKERS_TAB).map(function (r) {
    return {
      id: r.ID, name: r.Name, category: r.Category,
      lat: Number(r.Lat), lng: Number(r.Lng),
      score: r.Score === '' || r.Score === null ? null : Number(r.Score)
    };
  });
  cache.put('spike:markers', JSON.stringify(out), 30);
  return out;
}

/** (e) / S6: append one row under the script lock. The page fires many at once. */
function spikeWriteTestRow(caller, payload) {
  var batch = str_(payload.batch, 60, true, 'batch');
  var seq = num_(payload.seq, 0, 1000, 'seq');
  var clientTime = str_(payload.clientTime, 40, false);
  return withLock_(function () {
    var sh = getOrCreateSheet_(SPIKE_LOG_TAB, ['RowID', 'Email', 'Batch', 'Seq', 'ClientTime', 'ServerTime']);
    var row = [Utilities.getUuid(), caller.email, batch, seq, clientTime, new Date().toISOString()];
    sh.appendRow(row);
    return { rowId: row[0], rowCount: sh.getLastRow() - 1 };
  });
}

/** (f) / S7: what the poll counter shows. Kept cheap: one read of the log tab. */
function spikePoll(caller) {
  var rows = readRows_(SPIKE_LOG_TAB);
  var last = rows.slice(-5).reverse().map(function (r) {
    return { email: r.Email, batch: r.Batch, seq: r.Seq, serverTime: String(r.ServerTime) };
  });
  var byBatch = {};
  rows.forEach(function (r) { byBatch[r.Batch] = (byBatch[r.Batch] || 0) + 1; });
  return { rowCount: rows.length, last: last, byBatch: byBatch, serverTime: new Date().toISOString() };
}

/** (d) / S5: geocode 5 Edinburgh pubs. */
function spikeGeocodeTest(caller, payload) {
  var queries = Array.isArray(payload.queries) && payload.queries.length ? payload.queries.slice(0, 10) : SPIKE_PUBS;
  return queries.map(function (q) {
    try {
      return { query: String(q), result: geocodePlace_(q, EDINBURGH_BOUNDS) };
    } catch (e) {
      return { query: String(q), error: toPublicError_(e).message };
    }
  });
}

/** (d) / S5: one walking time. Defaults to Haymarket -> Waverley. */
function spikeWalkingTimeTest(caller, payload) {
  var from = str_(payload.from || 'Haymarket Station, Edinburgh', 200, true, 'from');
  var to = str_(payload.to || 'Edinburgh Waverley Station, Edinburgh', 200, true, 'to');
  return getWalkingTime_(from, to);
}
