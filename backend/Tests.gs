/**
 * Tests.gs: functions to run from the Apps Script editor (pick one in the
 * function dropdown, press Run, then open "Execution log").
 * They call the same code the API uses, without the web layer.
 */

function testAll() {
  testConfig();
  testPhase1();
  testPhase3();
  testPhase4();
  testPhase5();
  testPhase6();
  testPhase7();
  testOffline();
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
    check_('settings: readable with the right types', typeof st.SplitThreshold === 'number' && typeof st.PacingEnabled === 'boolean' && Array.isArray(st.LocalTagOptions));
    expectError_('settings: non-owner cannot save', 'OWNER_ONLY', function () { saveSettings(owner, { SplitThreshold: 25 }); });

    // Criteria and seed defaults exist
    check_('criteria: 36 defaults', table_('Criteria').rows.length >= 36);
    check_('seed: Edinburgh rows', table_('Seed').rows.filter(function (r) { return r.City === 'Edinburgh'; }).length >= 1);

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

/** Phase 3: criteria, weighted scores with skips, corrections, split flag, desire to try. */
function testPhase3() {
  var owner = { email: 'owner3@test.invalid', displayName: 'Owner' };
  var mate = { email: 'mate3@test.invalid', displayName: 'Mate' };
  var stranger = { email: 'stranger3@test.invalid', displayName: 'Stranger' };
  var tripId = null;
  try {
    // Pure scoring rules (section 4.2)
    var c = [{ key: 'a', weight: 1 }, { key: 'b', weight: 2 }, { key: 'c', weight: 1 }];
    check_('score: all Great = 100', personScore_({ a: 4, b: 4, c: 4 }, c) === 100);
    check_('score: all Poor = 0', personScore_({ a: 1, b: 1, c: 1 }, c) === 0);
    check_('score: skips are left out', personScore_({ a: 4, b: null, c: null }, c) === 100);
    check_('score: weights count (a=1,b=4x2 -> avg 3 -> 67)', personScore_({ a: 1, b: 4, c: null }, c) === 67);
    check_('score: everything skipped = no score', personScore_({ a: null, b: null, c: null }, c) === null);

    var crit = getCriteria(owner, {});
    check_('criteria: Pub has questions, Anchor none', crit.Pub && crit.Pub.length >= 2 && !crit.Anchor, (crit.Pub || []).length + ' Pub questions switched on');
    check_('criteria: every question has a key, label and weight', crit.Pub.every(function (q) { return q.key && q.label && typeof q.weight === 'number'; }));
    var k1 = crit.Pub[0].key, k2 = crit.Pub[1].key, k3 = crit.Pub[2] ? crit.Pub[2].key : null;
    var foodKey = pickKey_('Restaurant', 'food');
    var expect = function (scores) { return personScore_(scores, crit.Pub); };
    check_('criteria: one category', getCriteria(owner, { category: 'Grab_and_Go' }).length === activeKeys_('Grab_and_Go').length);

    var trip = createTrip(owner, { city: 'Edinburgh' });
    tripId = trip.tripId;
    addMember(owner, { tripId: tripId, email: mate.email, displayName: 'Mate' });
    var pub = savePlace(owner, { tripId: tripId, name: 'Test Pub', category: 'Pub', lat: 55.95, lng: -3.19 });
    var cafe = savePlace(owner, { tripId: tripId, name: 'Test Cafe', category: 'Restaurant' });
    var ground = savePlace(owner, { tripId: tripId, name: 'Test Ground', category: 'Anchor' });

    expectError_('rating: stranger blocked', 'NOT_A_MEMBER', function () { saveRating(stranger, { placeId: pub.placeId, scores: {} }); });
    expectError_('rating: landmarks not rated', 'VALIDATION', function () { saveRating(owner, { placeId: ground.placeId, scores: {} }); });
    expectError_('rating: unknown question', 'VALIDATION', function () { saveRating(owner, { placeId: pub.placeId, scores: { not_a_question_xyz: 3 } }); });
    expectError_('rating: 5 is out of range', 'VALIDATION', function () { var x = {}; x[k1] = 5; saveRating(owner, { placeId: pub.placeId, scores: x }); });
    expectError_('rating: halves not allowed', 'VALIDATION', function () { var x = {}; x[k1] = 2.5; saveRating(owner, { placeId: pub.placeId, scores: x }); });
    expectError_('rating: bad would-return', 'VALIDATION', function () { saveRating(owner, { placeId: pub.placeId, scores: {}, wouldReturn: 'Never' }); });

    var s1 = {}; s1[k1] = 4; s1[k2] = 2; if (k3) s1[k3] = null;
    var r1 = saveRating(owner, { placeId: pub.placeId, scores: s1, wouldReturn: 'Yes', pintPrice: 5.8, notes: 'Cold pint' });
    check_('rating: weighted score with skips left out (' + expect(s1) + ' with your weights)', r1.personScore === expect(s1), 'got ' + r1.personScore);
    check_('rating: unanswered stored as skip', Object.keys(r1.scores).length === crit.Pub.length && (!k3 || r1.scores[k3] === null));
    check_('rating: pint price kept for pubs', r1.pintPrice === 5.8);
    var sc = {}; sc[foodKey] = 3;
    var rc = saveRating(owner, { placeId: cafe.placeId, scores: sc, pintPrice: 6 });
    check_('rating: pint price dropped for non-pubs', rc.pintPrice === null);

    // Correct the same visit: the newer row for that visit wins.
    Utilities.sleep(5);
    var s2 = {}; s2[k1] = 4; s2[k2] = 4;
    saveRating(owner, { placeId: pub.placeId, visitTimestamp: r1.visitTimestamp, scores: s2, wouldReturn: 'Yes' });
    var s3 = {}; s3[k1] = 1; s3[k2] = 1;
    var mateRating = saveRating(mate, { placeId: pub.placeId, scores: s3, wouldReturn: 'Maybe' });
    var blendedExpected = Math.round((100 + expect(s3)) / 2);
    var p = getPlaces(mate, { tripId: tripId }).filter(function (x) { return x.placeId === pub.placeId; })[0];
    var mine = p.personScores.filter(function (s) { return s.email === owner.email; })[0];
    check_('correction replaces the score for that visit (100)', mine.score === 100, 'got ' + mine.score);
    check_('blended = mean of both people (' + blendedExpected + ')', p.blendedScore === blendedExpected, 'got ' + p.blendedScore);
    check_('split flag at a 100-point gap', p.split === true);
    check_('rated place is Been', p.status === 'Been');
    check_('person entry carries would-return', mine.wouldReturn === 'Yes');
    check_('getRatings: all 3 rows for the pub', getRatings(owner, { placeId: pub.placeId }).length === 3);
    check_('mate score 0 (all Poor)', mateRating.personScore === 0);

    // All skipped: Been, but no score.
    var cafeAll = saveRating(mate, { placeId: cafe.placeId, scores: {} });
    check_('all skipped: no person score', cafeAll.personScore === null);

    // Desire to try: per person, no overwriting, does not touch UpdatedAt.
    var before = getPlaces(owner, { tripId: tripId }).filter(function (x) { return x.placeId === ground.placeId; })[0].updatedAt;
    setDesireToTry(owner, { placeId: ground.placeId, value: 3 });
    var d = setDesireToTry(mate, { placeId: ground.placeId, value: 4 });
    check_('desire: both kept', d.desireToTry[owner.email] === 3 && d.desireToTry[mate.email] === 4);
    d = setDesireToTry(owner, { placeId: ground.placeId, value: null });
    check_('desire: clearing mine keeps mate\'s', !(owner.email in d.desireToTry) && d.desireToTry[mate.email] === 4);
    var after = getPlaces(owner, { tripId: tripId }).filter(function (x) { return x.placeId === ground.placeId; })[0];
    check_('desire: UpdatedAt unchanged, value visible in getPlaces', after.updatedAt === before && after.desireToTry[mate.email] === 4);
    expectError_('desire: 0 not allowed', 'VALIDATION', function () { setDesireToTry(owner, { placeId: ground.placeId, value: 0 }); });
  } catch (e) {
    check_('testPhase3 crashed', false, e.message);
  } finally {
    if (tripId) Logger.log('Cleaned up ' + deleteTripForTests_(tripId) + ' test rows.');
  }
}

/** Phase 4: check-ins, undo, derived status, poll versions. */
function testPhase4() {
  var owner = { email: 'owner4@test.invalid', displayName: 'Owner' };
  var mate = { email: 'mate4@test.invalid', displayName: 'Mate' };
  var stranger = { email: 'stranger4@test.invalid', displayName: 'Stranger' };
  var tripId = null;
  try {
    var trip = createTrip(owner, { city: 'Edinburgh' });
    tripId = trip.tripId;
    addMember(owner, { tripId: tripId, email: mate.email, displayName: 'Mate' });
    var pub = savePlace(owner, { tripId: tripId, name: 'Check Pub', category: 'Pub', lat: 55.95, lng: -3.19 });
    var bar = savePlace(owner, { tripId: tripId, name: 'Check Bar', category: 'Cocktails', lat: 55.951, lng: -3.191 });
    var statusOf = function (id) { return getPlaces(owner, { tripId: tripId }).filter(function (p) { return p.placeId === id; })[0].status; };

    var v0 = poll(owner, { tripId: tripId }).version;
    expectError_('check-in: stranger blocked', 'NOT_A_MEMBER', function () { addCheckIn(stranger, { tripId: tripId, type: 'PINT' }); });
    expectError_('check-in: bad type', 'VALIDATION', function () { addCheckIn(owner, { tripId: tripId, type: 'BEER' }); });
    expectError_('check-in: ARRIVE needs a place', 'VALIDATION', function () { addCheckIn(owner, { tripId: tripId, type: 'ARRIVE' }); });
    expectError_('check-in: bad mood', 'VALIDATION', function () { addCheckIn(owner, { tripId: tripId, type: 'MOOD', value: 'Steaming' }); });

    var arrive = addCheckIn(owner, { tripId: tripId, type: 'ARRIVE', placeId: pub.placeId, lat: 55.95, lng: -3.19 });
    check_('ARRIVE makes the place Been', statusOf(pub.placeId) === 'Been');
    var v1 = poll(mate, { tripId: tripId }).version;
    check_('poll version changes after a check-in', v1 !== v0);
    addCheckIn(mate, { tripId: tripId, type: 'PINT', placeId: pub.placeId });
    addCheckIn(mate, { tripId: tripId, type: 'MOOD', value: 'Feeling it' });
    var skip = addCheckIn(mate, { tripId: tripId, type: 'SKIP', placeId: bar.placeId });
    check_('SKIP makes the place Skipped', statusOf(bar.placeId) === 'Skipped');

    expectError_('undo: not your check-in', 'VALIDATION', function () { addCheckIn(owner, { tripId: tripId, type: 'UNDO', value: skip.checkInId }); });
    addCheckIn(mate, { tripId: tripId, type: 'UNDO', value: skip.checkInId });
    check_('undoing SKIP returns the place to Want', statusOf(bar.placeId) === 'Want');
    expectError_('undo: twice', 'VALIDATION', function () { addCheckIn(mate, { tripId: tripId, type: 'UNDO', value: skip.checkInId }); });
    addCheckIn(owner, { tripId: tripId, type: 'UNDO', value: arrive.checkInId });
    check_('undoing ARRIVE returns the place to Want', statusOf(pub.placeId) === 'Want');

    var all = getCheckIns(owner, { tripId: tripId });
    check_('getCheckIns: 6 rows, oldest first', all.length === 6 && all[0].type === 'ARRIVE');
    var since = poll(owner, { tripId: tripId, sinceIso: all[2].timestamp });
    var ids = since.checkIns.map(function (c) { return c.checkInId; });
    check_('poll: every check-in from sinceIso on, none earlier',
      all.slice(3).every(function (c) { return ids.indexOf(c.checkInId) !== -1; }) &&
      since.checkIns.every(function (c) { return c.timestamp >= all[2].timestamp; }));
    var v2 = since.version;
    check_('poll version stable without writes', poll(owner, { tripId: tripId }).version === v2);
    setDesireToTry(owner, { placeId: bar.placeId, value: 2 });
    check_('desire change bumps version', poll(owner, { tripId: tripId }).version !== v2);
    var sv = poll(owner, { tripId: tripId }).settingsVersion;
    bumpSettingsVersion_();
    check_('settings change shows up in poll', poll(owner, { tripId: tripId }).settingsVersion !== sv);
    expectError_('poll: stranger blocked', 'NOT_A_MEMBER', function () { poll(stranger, { tripId: tripId }); });
  } catch (e) {
    check_('testPhase4 crashed', false, e.message);
  } finally {
    if (tripId) Logger.log('Cleaned up ' + deleteTripForTests_(tripId) + ' test rows.');
  }
}

/** Phase 5: routes, ordering, stale-edit rejection, validation. */
function testPhase5() {
  var owner = { email: 'owner5@test.invalid', displayName: 'Owner' };
  var mate = { email: 'mate5@test.invalid', displayName: 'Mate' };
  var stranger = { email: 'stranger5@test.invalid', displayName: 'Stranger' };
  var tripId = null;
  try {
    var trip = createTrip(owner, { city: 'Edinburgh' });
    tripId = trip.tripId;
    addMember(owner, { tripId: tripId, email: mate.email, displayName: 'Mate' });
    var a = savePlace(owner, { tripId: tripId, name: 'Stop A', category: 'Pub', lat: 55.95, lng: -3.19 });
    var b = savePlace(owner, { tripId: tripId, name: 'Stop B', category: 'Pub', lat: 55.951, lng: -3.191 });
    var c = savePlace(owner, { tripId: tripId, name: 'Stop C', category: 'Grab_and_Go', lat: 55.952, lng: -3.192 });
    var other = createTrip(owner, { city: 'Cardiff' });
    var foreign = savePlace(owner, { tripId: other.tripId, name: 'Elsewhere', category: 'Pub' });

    var r = createRoute(owner, { tripId: tripId, name: 'Saturday crawl' });
    check_('route: created empty', r.stops.length === 0 && r.name === 'Saturday crawl');
    expectError_('route: stranger cannot create', 'NOT_A_MEMBER', function () { createRoute(stranger, { tripId: tripId, name: 'x' }); });

    var s1 = saveRouteStops(owner, { routeId: r.routeId, expectedUpdatedAt: r.updatedAt, stops: [{ placeId: a.placeId }, { placeId: b.placeId }, { placeId: c.placeId }] });
    check_('route: three stops in order', s1.stops.map(function (x) { return x.placeId; }).join() === [a.placeId, b.placeId, c.placeId].join());
    check_('route: updatedAt moves on', s1.updatedAt !== r.updatedAt);

    // Mate reorders using the latest version: fine.
    var s2 = saveRouteStops(mate, { routeId: r.routeId, expectedUpdatedAt: s1.updatedAt, stops: [{ placeId: c.placeId }, { placeId: a.placeId, visited: true }, { placeId: b.placeId }] });
    check_('route: mate reorder saved', s2.stops[0].placeId === c.placeId && s2.stops[1].visited === true && s2.updatedBy === mate.email);

    // Owner still holds s1: refused, with the latest attached.
    try {
      saveRouteStops(owner, { routeId: r.routeId, expectedUpdatedAt: s1.updatedAt, stops: [{ placeId: a.placeId }] });
      check_('route: stale save refused', false, 'it saved');
    } catch (e) {
      check_('route: stale save refused with latest copy', e.appCode === 'STALE_ROUTE' && e.extra && e.extra.latest.stops[0].placeId === c.placeId);
    }
    check_('route: nothing lost after the refused save', getRoute(owner, { routeId: r.routeId }).stops.length === 3);

    expectError_('route: place from another trip', 'VALIDATION', function () { saveRouteStops(owner, { routeId: r.routeId, expectedUpdatedAt: s2.updatedAt, stops: [{ placeId: foreign.placeId }] }); });
    expectError_('route: same place twice', 'VALIDATION', function () { saveRouteStops(owner, { routeId: r.routeId, expectedUpdatedAt: s2.updatedAt, stops: [{ placeId: a.placeId }, { placeId: a.placeId }] }); });
    expectError_('route: stranger cannot read', 'NOT_A_MEMBER', function () { getRoute(stranger, { routeId: r.routeId }); });

    var renamed = saveRouteStops(owner, { routeId: r.routeId, expectedUpdatedAt: s2.updatedAt, stops: s2.stops, name: 'Match day' });
    check_('route: rename keeps stops', renamed.name === 'Match day' && renamed.stops.length === 3);
    var emptied = saveRouteStops(owner, { routeId: r.routeId, expectedUpdatedAt: renamed.updatedAt, stops: [] });
    check_('route: can be emptied and still exists', emptied.stops.length === 0 && getRoutes(owner, { tripId: tripId }).length === 1);

    var v = poll(owner, { tripId: tripId }).version;
    createRoute(mate, { tripId: tripId, name: 'Sunday' });
    check_('route: changes bump the poll version', poll(owner, { tripId: tripId }).version !== v);
    check_('route: list shows both, by name', getRoutes(mate, { tripId: tripId }).map(function (x) { return x.name; }).join() === 'Match day,Sunday');
    deleteRoute(mate, { routeId: r.routeId });
    expectError_('route: deleted route is gone', 'NOT_FOUND', function () { getRoute(owner, { routeId: r.routeId }); });
    deleteTripForTests_(other.tripId);
  } catch (e) {
    check_('testPhase5 crashed', false, e.message);
  } finally {
    if (tripId) Logger.log('Cleaned up ' + deleteTripForTests_(tripId) + ' test rows.');
  }
}

/** Phase 6: settings checks, criteria editing rules, CSV parsing, imports, removing members. */
function testPhase6() {
  var owner = { email: 'owner6@test.invalid', displayName: 'Owner' };
  var mate = { email: 'mate6@test.invalid', displayName: 'Mate' };
  var tripId = null;
  try {
    // Settings validation (pure, nothing saved)
    expectError_('settings: refresh under 10 s refused', 'VALIDATION', function () { validateSettings_({ RefreshSeconds: 1 }); });
    expectError_('settings: bands must go up', 'VALIDATION', function () { validateSettings_({ ScoreAmber: 20 }); });
    expectError_('settings: currency is 3 letters', 'VALIDATION', function () { validateSettings_({ Currency: 'Pounds' }); });
    var okSettings = validateSettings_({ Currency: 'eur', DetourFactor: 1.4 });
    check_('settings: valid values pass and are tidied', okSettings.Currency === 'EUR' && okSettings.DetourFactor === '1.4');

    // Criteria editing rules (pure)
    var existing = [{ key: 'food', label: 'Food', weight: 1 }, { key: 'value', label: 'Value', weight: 1 }];
    var n = normalizeCriteria_('Restaurant', [{ key: 'food', label: 'Food quality', weight: 2 }, { label: 'Staff knowledge' }], existing);
    check_('criteria: existing key kept with new label', n[0].key === 'food' && n[0].label === 'Food quality' && n[0].weight === 2);
    check_('criteria: new question gets a key from its label', n[1].key === 'staff_knowledge' && n[1].active === true);
    check_('criteria: missing question is hidden, not deleted', n.some(function (c) { return c.key === 'value' && c.active === false; }));
    expectError_('criteria: at least one switched on', 'VALIDATION', function () { normalizeCriteria_('Restaurant', [{ key: 'food', label: 'Food', active: false }], existing); });

    // CSV parser
    var grid = parseCsv_('Name,Notes\r\n"Bar, The","He said ""hi"""\n\nPlain,x');
    check_('csv: quotes, commas, blank lines', grid.length === 3 && grid[1][0] === 'Bar, The' && grid[1][1] === 'He said "hi"' && grid[2][0] === 'Plain');

    var edinburgh = table_('Seed').rows.filter(function (r) { return r.City === 'Edinburgh'; });
    var bowInSeed = edinburgh.some(function (r) { return String(r.Name).toLowerCase() === 'the bow bar'; });
    check_('seed cities include Edinburgh (' + edinburgh.length + ')', getSeedCities(owner).some(function (c) { return c.city === 'Edinburgh' && c.count === edinburgh.length; }));

    var trip = createTrip(owner, { city: 'Edinburgh' });
    tripId = trip.tripId;
    addMember(owner, { tripId: tripId, email: mate.email, displayName: 'Mate' });

    // CSV import
    var csv = 'Name,Category,Area,Lat,Lng,Local tags,Notes\n' +
      'CSV With Coords,Pub,Old Town,55.95,-3.19,"hidden_gem,great_guinness",Has coords\n' +
      'The Bow Bar,whisky bar,Old Town,,,,Looked up\n' +
      'Bad Category,Nightclub,,,,,\n' +
      'CSV With Coords,Pub,,,,,Duplicate\n' +
      'Half Coords,Pub,,55.9,,,';
    var imp = importCsv(mate, { tripId: tripId, csvText: csv });
    check_('csv import: 2 added', imp.added === 2, JSON.stringify(imp));
    check_('csv import: 3 skipped with reasons', imp.skipped.length === 3 && imp.skipped.some(function (x) { return /Nightclub/.test(x.reason); }) && imp.skipped.some(function (x) { return /already/.test(x.reason); }));
    check_('csv import: blank coords looked up or listed', imp.geocoded + imp.unmatched.length === 1);
    var placesNow = getPlaces(owner, { tripId: tripId });
    var withCoords = placesNow.filter(function (p) { return p.name === 'CSV With Coords'; })[0];
    check_('csv import: given coords kept and confirmed, tags parsed', withCoords && withCoords.lat === 55.95 && withCoords.coordConfirmed === true && withCoords.localTags.length === 2 && withCoords.source === 'Own');
    var bow = placesNow.filter(function (p) { return p.name === 'The Bow Bar'; })[0];
    check_('csv import: looked-up pin left unconfirmed', bow && bow.category === 'Whisky_Bar' && bow.coordConfirmed === false);
    expectError_('csv import: needs Name and Category columns', 'VALIDATION', function () { importCsv(mate, { tripId: tripId, csvText: 'Title,Kind\nx,y' }); });

    // Seed import (looks up 29 places with Google: takes a little while)
    var seed = importSeed(owner, { tripId: tripId, city: 'Edinburgh' });
    var expectAdded = edinburgh.length - (bowInSeed ? 1 : 0); // The Bow Bar came in by CSV above
    check_('seed import: ' + expectAdded + ' added', seed.added === expectAdded, JSON.stringify({ added: seed.added, skipped: seed.skipped.length }));
    check_('seed import: looked up ' + seed.geocoded + ', ' + seed.unmatched.length + ' need a pin by hand', seed.geocoded + seed.unmatched.length <= expectAdded);
    var seeded = getPlaces(owner, { tripId: tripId }).filter(function (p) { return p.source === 'Seed'; });
    check_('seed import: every seed pin is unconfirmed', seeded.length === expectAdded && seeded.every(function (p) { return p.coordConfirmed === false; }));
    var t2 = getTrip(owner, { tripId: tripId });
    check_('seed import: venue set from the seed (if Murrayfield was found)', seed.venueSet ? t2.venueLat !== null : true, seed.venueSet || 'not found by lookup');
    var again = importSeed(owner, { tripId: tripId, city: 'Edinburgh' });
    check_('seed import twice adds nothing', again.added === 0 && again.skipped.length === edinburgh.length);

    // Members
    expectError_('removeMember: not by a member', 'OWNER_ONLY', function () { removeMember(mate, { tripId: tripId, email: owner.email }); });
    expectError_('removeMember: owner cannot be removed', 'VALIDATION', function () { removeMember(owner, { tripId: tripId, email: owner.email }); });
    var left = removeMember(owner, { tripId: tripId, email: mate.email });
    check_('removeMember: mate removed', left.length === 1 && !memberRole_(mate.email, tripId));
  } catch (e) {
    check_('testPhase6 crashed', false, e.message);
  } finally {
    if (tripId) Logger.log('Cleaned up ' + deleteTripForTests_(tripId) + ' test rows.');
  }
}

/** Phase 7 (v1.1): trip recap and exact walking times. */
function testPhase7() {
  var owner = { email: 'owner7@test.invalid', displayName: 'Owner' };
  var mate = { email: 'mate7@test.invalid', displayName: 'Mate' };
  var tripId = null;
  try {
    var trip = createTrip(owner, { city: 'Edinburgh' });
    tripId = trip.tripId;
    addMember(owner, { tripId: tripId, email: mate.email, displayName: 'Mate' });
    var a = savePlace(owner, { tripId: tripId, name: 'Recap Pub A', category: 'Pub', lat: 55.9486, lng: -3.1957 });
    var b = savePlace(owner, { tripId: tripId, name: 'Recap Pub B', category: 'Pub', lat: 55.9530, lng: -3.2040 });
    var c = savePlace(owner, { tripId: tripId, name: 'Recap Cafe', category: 'Restaurant', lat: 55.9500, lng: -3.1900 });
    var d = savePlace(owner, { tripId: tripId, name: 'Recap No Pin', category: 'Pub' });

    var gk = pickKey_('Pub', 'guinness_taste', 0), vk = pickKey_('Pub', 'value', 1), fk = pickKey_('Restaurant', 'food', 0);
    var sc_ = function (pairs) { var o = {}; pairs.forEach(function (p) { o[p[0]] = p[1]; }); return o; };
    saveRating(owner, { placeId: a.placeId, scores: sc_([[gk, 4], [vk, 4]]), wouldReturn: 'Yes', pintPrice: 5.2 });
    saveRating(mate, { placeId: a.placeId, scores: sc_([[gk, 4], [vk, 4]]), wouldReturn: 'Yes', pintPrice: 5.4 });
    saveRating(owner, { placeId: b.placeId, scores: sc_([[gk, 1], [vk, 1]]), wouldReturn: 'No', pintPrice: 6.9 });
    saveRating(mate, { placeId: b.placeId, scores: sc_([[gk, 4], [vk, 4]]), wouldReturn: 'Maybe' });
    saveRating(owner, { placeId: c.placeId, scores: sc_([[fk, 4]]), wouldReturn: 'Yes' });
    addCheckIn(owner, { tripId: tripId, type: 'PINT', placeId: a.placeId });
    addCheckIn(owner, { tripId: tripId, type: 'PINT', placeId: a.placeId });
    var oops = addCheckIn(owner, { tripId: tripId, type: 'WHISKY' });
    addCheckIn(owner, { tripId: tripId, type: 'UNDO', value: oops.checkInId });
    addCheckIn(mate, { tripId: tripId, type: 'FOOD', placeId: c.placeId });

    var r = getTripRecap(mate, { tripId: tripId });
    check_('recap: top place is Recap Pub A or Recap Cafe (both 100)', r.top[0].score === 100 && /Recap (Pub A|Cafe)/.test(r.top[0].name));
    check_('recap: Recap Pub B is lowest', r.worst && r.worst.name === 'Recap Pub B');
    check_('recap: B is a split decision', r.splits.some(function (s) { return s.name === 'Recap Pub B'; }));
    var g = r.awards.filter(function (x) { return x.id === 'guinness'; })[0];
    if (/^guinness_/.test(gk)) check_('recap: best Guinness = Recap Pub A (4/4)', g && g.place === 'Recap Pub A' && g.average === 4);
    else check_('recap: Guinness award skipped (no Guinness question switched on)', true);
    if (fk === 'food') check_('recap: best food = Recap Cafe', r.awards.some(function (x) { return x.id === 'food' && x.place === 'Recap Cafe'; }));
    else check_('recap: food award skipped (no Food question switched on)', true);
    check_('recap: pints cheapest 5.2 at A, dearest 6.9 at B', r.pints && r.pints.cheapest.price === 5.2 && r.pints.dearest.place === 'Recap Pub B' && r.pints.count === 3);
    check_('recap: everyone would go back to A and the cafe', r.goBack.indexOf('Recap Pub A') !== -1 && r.goBack.indexOf('Recap Cafe') !== -1 && r.goBack.indexOf('Recap Pub B') === -1);
    var me = r.people.filter(function (p) { return p.name === 'Owner'; })[0];
    check_('recap: owner 2 pints, undone whisky not counted', me && me.pints === 2 && me.whiskies === 0 && me.rated === 3);
    check_('recap: counts', r.counts.places === 4 && r.counts.visited === 3 && r.counts.rated === 3);

    // Exact walking times (real Google look-ups in the editor)
    var t = getExactWalkingTime(owner, { tripId: tripId, from: { lat: 55.9486, lng: -3.1957 }, to: { lat: 55.9530, lng: -3.2040 } });
    check_('exact walk: a time comes back', t && t.seconds > 0, t ? t.text : 'none');
    var route = createRoute(owner, { tripId: tripId, name: 'Timed' });
    route = saveRouteStops(owner, { routeId: route.routeId, expectedUpdatedAt: route.updatedAt, stops: [{ placeId: a.placeId }, { placeId: d.placeId }, { placeId: b.placeId }, { placeId: c.placeId }] });
    var legs = getRouteWalkingTimes(owner, { routeId: route.routeId });
    check_('route times: 3 legs, the two next to the pinless stop are empty', legs.legs.length === 3 && legs.legs[0] === null && legs.legs[1] === null && legs.legs[2] && legs.totalSeconds === legs.legs[2].seconds);
    var fromMe = getRouteWalkingTimes(owner, { routeId: route.routeId, from: { lat: 55.951, lng: -3.199 } });
    check_('route times from me: an extra first leg', fromMe.legs.length === 4 && fromMe.legs[0] && fromMe.legs[0].fromPlaceId === 'me');
    expectError_('exact walk: needs both points', 'VALIDATION', function () { getExactWalkingTime(owner, { tripId: tripId, from: { lat: 55.9 }, to: { lat: 55.9, lng: -3.2 } }); });
  } catch (e) {
    check_('testPhase7 crashed', false, e.message);
  } finally {
    if (tripId) Logger.log('Cleaned up ' + deleteTripForTests_(tripId) + ' test rows.');
  }
}

/** Offline mode: resending the same check-in or rating stores it once; tap times are kept. */
function testOffline() {
  var owner = { email: 'owner8@test.invalid', displayName: 'Owner' };
  var tripId = null;
  try {
    tripId = createTrip(owner, { city: 'Edinburgh' }).tripId;
    var pub = savePlace(owner, { tripId: tripId, name: 'Offline Pub', category: 'Pub' });
    var id = Utilities.getUuid();
    var tapped = new Date(Date.now() - 40 * 60e3).toISOString();
    var c1 = addCheckIn(owner, { tripId: tripId, type: 'PINT', checkInId: id, timestamp: tapped });
    var c2 = addCheckIn(owner, { tripId: tripId, type: 'PINT', checkInId: id, timestamp: tapped });
    check_('check-in resent: stored once', getCheckIns(owner, { tripId: tripId }).length === 1 && c1.checkInId === id && c2.checkInId === id);
    check_('check-in keeps the tap time', c1.timestamp === tapped);
    var old = addCheckIn(owner, { tripId: tripId, type: 'PINT', timestamp: '2001-01-01T00:00:00Z' });
    check_('implausible tap time falls back to now', Date.now() - Date.parse(old.timestamp) < 60e3);
    var rid = Utilities.getUuid();
    var one = {}; one[pickKey_('Pub', 'value', 0)] = 4;
    saveRating(owner, { placeId: pub.placeId, ratingId: rid, scores: one });
    saveRating(owner, { placeId: pub.placeId, ratingId: rid, scores: one });
    check_('rating resent: stored once', getRatings(owner, { placeId: pub.placeId }).length === 1);
  } catch (e) {
    check_('testOffline crashed', false, e.message);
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

/** Keys of the questions switched on for a category, in order (the tests use YOUR Criteria tab). */
function activeKeys_(category) {
  return (activeCriteria_()[category] || []).map(function (c) { return c.key; });
}

/** The preferred question key if it is switched on, else the n-th one that is. */
function pickKey_(category, preferred, n) {
  var keys = activeKeys_(category);
  return keys.indexOf(preferred) !== -1 ? preferred : keys[n || 0];
}

function check_(label, ok, detail) {
  Logger.log((ok ? 'PASS ' : 'FAIL ') + label + (detail ? ': ' + detail : ''));
}
