/**
 * Tests.gs: functions to run from the Apps Script editor (pick one in the
 * function dropdown, press Run, then open "Execution log").
 * They call the same code the API uses, without the web layer.
 */

function testAll() {
  testConfig();
  testParseMapsUrl();
  testGeocode();
  testWalkingTime();
  testLockedWrite();
  Logger.log('testAll finished. Check each line above for FAIL.');
}

/** Script Properties are set and the tabs exist. */
function testConfig() {
  var p = PropertiesService.getScriptProperties();
  check_('OAUTH_CLIENT_ID set', /\.apps\.googleusercontent\.com$/.test(p.getProperty('OAUTH_CLIENT_ID') || ''));
  check_('ALLOWED_EMAILS set', !!(p.getProperty('ALLOWED_EMAILS') || '').trim());
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  [SESSIONS_TAB, SPIKE_MARKERS_TAB, SPIKE_LOG_TAB].forEach(function (t) {
    check_('Tab ' + t + ' exists', !!ss.getSheetByName(t));
  });
}

/** Link parsing without any network calls. */
function testParseMapsUrl() {
  var full = 'https://www.google.com/maps/place/The+Bow+Bar/@55.9481,-3.1950,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d55.94823!4d-3.19412';
  var a = parseMapsUrl_(full);
  check_('full link: name', a && a.name === 'The Bow Bar');
  check_('full link: uses !3d!4d pin', a && a.lat === 55.94823 && a.lng === -3.19412);
  var b = parseMapsUrl_('https://www.google.com/maps/@55.95,-3.19,15z');
  check_('viewport-only link', b && b.lat === 55.95 && b.precision.indexOf('centre') !== -1);
  var c = parseMapsUrl_('https://maps.google.com/?q=55.9,-3.2');
  check_('?q=lat,lng link', c && c.lat === 55.9 && c.lng === -3.2);
  check_('short link needs network', parseMapsUrl_('https://maps.app.goo.gl/abc123') === null);
  check_('host allow-list blocks others', !MAPS_HOST_RE.test('https://evil.example.com/maps'));
  check_('host allow-list allows short links', MAPS_HOST_RE.test('https://maps.app.goo.gl/abc'));
}

function testGeocode() {
  spikeGeocodeTest(null, {}).forEach(function (r) {
    check_('geocode ' + r.query, !!r.result,
      r.result ? r.result.lat + ',' + r.result.lng + ' (' + r.result.matchNote + ')' : (r.error || 'no result'));
  });
}

function testWalkingTime() {
  var w = spikeWalkingTimeTest(null, {});
  check_('walking time Haymarket -> Waverley', w && w.seconds > 0, w.text + ', ' + w.distanceText);
}

function testLockedWrite() {
  var r = spikeWriteTestRow({ email: 'editor-test' }, { batch: 'editor-test', seq: 1, clientTime: new Date().toISOString() });
  check_('locked write', r && r.rowCount > 0, 'rows now ' + r.rowCount);
}

/** Paste a real short link here and run it to check redirect following (S8). */
function testResolveShortLink() {
  var url = 'https://maps.app.goo.gl/REPLACE_ME';
  try {
    Logger.log(JSON.stringify(resolveMapsLink(null, { url: url })));
  } catch (e) {
    Logger.log('FAIL: ' + e.message);
  }
}

function check_(label, ok, detail) {
  Logger.log((ok ? 'PASS ' : 'FAIL ') + label + (detail ? ': ' + detail : ''));
}
