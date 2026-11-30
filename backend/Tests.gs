/**
 * Tests.gs: functions to run from the Apps Script editor (pick one in the
 * function dropdown, press Run, then open "Execution log").
 * They call the same code the API uses, without the web layer.
 */

function testAll() {
  testConfig();
  testPhase1();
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
  Object.keys(SCHEMA).concat([SPIKE_MARKERS_TAB, SPIKE_LOG_TAB]).forEach(function (t) {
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

/**
 * Phase 1: trips, members, places, settings and the membership checks.
 * Uses made-up test accounts and deletes everything it creates at the end.
 */
function testPhase1() {
  var owner = { email: 'owner@test.invalid', displayName: 'Test Owner' };
  var mate = { email: 'mate@test.invalid', displayName: 'Test Mate' };
  var stranger = { email: 'stranger@test.invalid', displayName: 'Stranger' };
  var tripId = null;
  try {
    // Settings
    var st = getSettings(owner);
    check_('settings: defaults readable', st.SplitThreshold === 30 && st.PacingEnabled === false && st.LocalTagOptions.length === 6);
    expectError_('settings: non-owner cannot save', 'OWNER_ONLY', function () { saveSettings(owner, { SplitThreshold: 25 }); });

    // Criteria and seed defaults exist
    check_('criteria: 36 defaults', table_('Criteria').rows.length >= 36);
    check_('seed: Edinburgh rows', table_('Seed').rows.filter(function (r) { return r.City === 'Edinburgh'; }).length === 29);

    // Trips
    expectError_('createTrip: city required', 'VALIDATION', function () { createTrip(owner, { city: '' }); });
    expectError_('createTrip: end before start', 'VALIDATION', function () { createTrip(owner, { city: 'X', startDate: '2026-12-05', endDate: '2026-12-01' }); });
    var trip = createTrip(owner, { city: 'Edinburgh', startDate: '2026-12-05', endDate: '2026-12-07', fixture: 'Test fixture', kickoffIso: '2026-12-06T14:30:00Z', venueName: 'Murrayfield' });
    tripId = trip.tripId;
    check_('createTrip: owner is member', trip.myRole === 'Owner' && trip.members.length === 1);
    check_('createTrip: dates stay text', trip.startDate === '2026-12-05' && trip.kickoffIso === '2026-12-06T14:30:00.000Z');

    // Members
    expectError_('stranger cannot read trip', 'NOT_A_MEMBER', function () { getTrip(stranger, { tripId: tripId }); });
    expectError_('stranger cannot read places', 'NOT_A_MEMBER', function () { getPlaces(stranger, { tripId: tripId }); });
    check_('stranger cannot sign in', !isKnownUser_(stranger.email));
    addMember(owner, { tripId: tripId, email: 'Mate@Test.invalid', displayName: 'Test Mate' });
    check_('mate can sign in after being added', isKnownUser_(mate.email));
    check_('mate sees trip', getMyTrips(mate).some(function (t) { return t.tripId === tripId && t.myRole === 'Member'; }));
    expectError_('addMember: duplicate', 'VALIDATION', function () { addMember(owner, { tripId: tripId, email: mate.email }); });
    expectError_('addMember: member is not owner', 'OWNER_ONLY', function () { addMember(mate, { tripId: tripId, email: 'x@test.invalid' }); });
    expectError_('addMember: bad email', 'VALIDATION', function () { addMember(owner, { tripId: tripId, email: 'not-an-email' }); });
    expectError_('updateTrip: member is not owner', 'OWNER_ONLY', function () { updateTrip(mate, { tripId: tripId, lodgingName: 'X' }); });
    var up = updateTrip(owner, { tripId: tripId, lodgingName: 'Test Hotel', lodgingLat: 55.95, lodgingLng: -3.19 });
    check_('updateTrip: lodging saved', up.lodgingName === 'Test Hotel' && up.lodgingLat === 55.95 && up.city === 'Edinburgh');

    // Places
    expectError_('savePlace: bad category', 'VALIDATION', function () { savePlace(mate, { tripId: tripId, name: 'X', category: 'Nightclub' }); });
    expectError_('savePlace: half a coordinate', 'VALIDATION', function () { savePlace(mate, { tripId: tripId, name: 'X', category: 'Pub', lat: 55.9 }); });
    expectError_('savePlace: bad tag', 'VALIDATION', function () { savePlace(mate, { tripId: tripId, name: 'X', category: 'Pub', localTags: 'two words' }); });
    var place = savePlace(mate, { tripId: tripId, name: '=Test Pub', category: 'Pub', area: 'Old Town', lat: 55.948, lng: -3.194,
      coordConfirmed: true, localTags: ['Proper_Boozer', 'hidden_gem'], hoursNote: 'Kitchen closes at 8' });
    check_('savePlace: saved as Own with Manual coords', place.source === 'Own' && place.coordSource === 'Manual' && place.coordConfirmed === true);
    check_('savePlace: tags normalised', place.localTags.join(',') === 'proper_boozer,hidden_gem');
    var noCoords = savePlace(mate, { tripId: tripId, name: 'No Coords Bar', category: 'Pub', coordConfirmed: true });
    check_('savePlace: no coords cannot be confirmed', noCoords.coordConfirmed === false && noCoords.lat === null);

    var g = geocodePlace(mate, { tripId: tripId, query: 'The Bow Bar' });
    check_('geocodePlace: adds trip city, returns candidates', g.query === 'The Bow Bar, Edinburgh' && g.candidates.length >= 1,
      g.candidates[0] ? g.candidates[0].formattedAddress + ' (' + g.candidates[0].matchNote + ')' : 'no candidates');
    expectError_('geocodePlace: stranger blocked', 'NOT_A_MEMBER', function () { geocodePlace(stranger, { tripId: tripId, query: 'x' }); });

    var list = getPlaces(owner, { tripId: tripId });
    var p1 = list.filter(function (p) { return p.placeId === place.placeId; })[0];
    check_('getPlaces: both places, status Want, unrated', list.length === 2 && p1.status === 'Want' && p1.blendedScore === null);
    check_('getPlaces: formula text kept as text', p1.name === '=Test Pub');

    var edited = updatePlace(owner, { placeId: place.placeId, notes: 'Great snug', expectedUpdatedAt: place.updatedAt });
    check_('updatePlace: only sent fields change', edited.notes === 'Great snug' && edited.hoursNote === 'Kitchen closes at 8');
    expectError_('updatePlace: stale edit rejected', 'STALE', function () { updatePlace(mate, { placeId: place.placeId, notes: 'old', expectedUpdatedAt: place.updatedAt }); });
    expectError_('updatePlace: stranger blocked', 'NOT_A_MEMBER', function () { updatePlace(stranger, { placeId: place.placeId, notes: 'x' }); });

    // Derived status, blended score and split flag (rows written directly; the rating screen is Phase 3)
    withLock_(function () {
      appendRecords_('Ratings', [
        { RatingID: 'r1', PlaceID: place.placeId, TripID: tripId, UserEmail: owner.email, VisitTimestamp: '2026-12-05T20:00:00Z', PersonScore: 40, CreatedAt: '2026-12-05T20:01:00Z' },
        { RatingID: 'r2', PlaceID: place.placeId, TripID: tripId, UserEmail: owner.email, VisitTimestamp: '2026-12-05T20:00:00Z', PersonScore: 90, CreatedAt: '2026-12-05T20:05:00Z' },
        { RatingID: 'r3', PlaceID: place.placeId, TripID: tripId, UserEmail: mate.email, VisitTimestamp: '2026-12-05T20:00:00Z', PersonScore: 50, CreatedAt: '2026-12-05T20:02:00Z' }
      ]);
      appendRecords_('CheckIns', [{ CheckInID: 'c1', TripID: tripId, UserEmail: mate.email, PlaceID: noCoords.placeId, Type: 'SKIP', Timestamp: '2026-12-05T21:00:00Z' }]);
    });
    invalidatePlaces_(tripId);
    list = getPlaces(owner, { tripId: tripId });
    p1 = list.filter(function (p) { return p.placeId === place.placeId; })[0];
    var p2 = list.filter(function (p) { return p.placeId === noCoords.placeId; })[0];
    check_('derived: latest rating per person wins (90 not 40)', p1.personScores.filter(function (s) { return s.email === owner.email; })[0].score === 90);
    check_('derived: blended = mean(90, 50) = 70', p1.blendedScore === 70, 'got ' + p1.blendedScore);
    check_('derived: split flag at 40-point gap', p1.split === true);
    check_('derived: rated place is Been', p1.status === 'Been');
    check_('derived: SKIP check-in is Skipped', p2.status === 'Skipped');
  } catch (e) {
    check_('testPhase1 crashed', false, e.message);
  } finally {
    if (tripId) Logger.log('Cleaned up ' + deleteTripForTests_(tripId) + ' test rows.');
  }
}

function expectError_(label, code, fn) {
  try {
    fn();
    check_(label, false, 'expected ' + code + ' but it succeeded');
  } catch (e) {
    check_(label, e.appCode === code, e.appCode === code ? '' : 'expected ' + code + ', got ' + (e.appCode || e.message));
  }
}

function check_(label, ok, detail) {
  Logger.log((ok ? 'PASS ' : 'FAIL ') + label + (detail ? ': ' + detail : ''));
}
