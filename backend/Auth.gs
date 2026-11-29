/**
 * Auth.gs: sign-in and sessions.
 *
 * Flow:
 *  1. The page gets a Google ID token from the free "Sign in with Google" button.
 *  2. login() checks it with Google's free tokeninfo endpoint (audience, issuer,
 *     expiry, verified email).
 *  3. login() creates a random session token, stores only its SHA-256 hash in
 *     the Sessions tab, and returns the raw token to the page.
 *  4. Every other call sends the session token; requireSession_() maps it to an email.
 *
 * Script Properties used (Project Settings -> Script Properties):
 *   OAUTH_CLIENT_ID  the Web client ID from Google Cloud (public value)
 *   ALLOWED_EMAILS   Phase 0 only: comma-separated emails allowed to sign in.
 *                    Phase 1 replaces this with the Members tab.
 */

var SESSIONS_TAB = 'Sessions';
var SESSIONS_HEADERS = ['TokenHash', 'Email', 'DisplayName', 'CreatedAt', 'LastSeenAt', 'ExpiresAt'];
var SESSION_DAYS_DEFAULT = 30;
var SESSION_CACHE_SECONDS = 300;

function login(caller, payload) {
  var idToken = str_(payload.idToken, 5000, true, 'idToken');
  var claims = verifyGoogleIdToken_(idToken);
  var email = String(claims.email).toLowerCase();

  if (!isAllowedEmail_(email)) {
    throw appError_('NOT_A_MEMBER', 'Signed in as ' + email + ', but this account is not on the list. Ask the trip owner to add you.');
  }

  var displayName = str_(claims.name || claims.given_name || email.split('@')[0], 100, false);
  var token = Utilities.getUuid() + Utilities.getUuid(); // 244 random bits
  var hash = sha256Hex_(token);
  var now = new Date();
  var expires = new Date(now.getTime() + SESSION_DAYS_DEFAULT * 24 * 3600 * 1000);

  withLock_(function () {
    var sh = getOrCreateSheet_(SESSIONS_TAB, SESSIONS_HEADERS);
    purgeExpiredSessions_(sh, now);
    sh.appendRow([hash, email, displayName, now.toISOString(), now.toISOString(), expires.toISOString()]);
  });

  CacheService.getScriptCache().put('sess:' + hash,
    JSON.stringify({ email: email, displayName: displayName, expiresAt: expires.toISOString() }),
    SESSION_CACHE_SECONDS);

  return { token: token, email: email, displayName: displayName, expiresAt: expires.toISOString() };
}

function logout(caller, payload, token) {
  var hash = sha256Hex_(String(token));
  CacheService.getScriptCache().remove('sess:' + hash);
  withLock_(function () {
    var sh = getOrCreateSheet_(SESSIONS_TAB, SESSIONS_HEADERS);
    var col = sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), 1).getValues();
    for (var i = col.length - 1; i >= 0; i--) {
      if (col[i][0] === hash) sh.deleteRow(i + 2);
    }
  });
  return { signedOut: true };
}

function whoAmI(caller) {
  return caller;
}

/** Map a session token to { email, displayName } or throw AUTH_REQUIRED. */
function requireSession_(token) {
  if (!token || typeof token !== 'string' || token.length > 200) {
    throw appError_('AUTH_REQUIRED', 'Please sign in.');
  }
  var hash = sha256Hex_(token);
  var cache = CacheService.getScriptCache();
  var cached = cache.get('sess:' + hash);
  var sess = cached ? JSON.parse(cached) : null;

  if (!sess) {
    var rows = readRows_(SESSIONS_TAB);
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].TokenHash === hash) {
        sess = { email: rows[i].Email, displayName: rows[i].DisplayName, expiresAt: String(rows[i].ExpiresAt) };
        break;
      }
    }
    if (sess) cache.put('sess:' + hash, JSON.stringify(sess), SESSION_CACHE_SECONDS);
  }

  if (!sess || new Date(sess.expiresAt).getTime() < Date.now()) {
    throw appError_('AUTH_REQUIRED', 'Your session has expired. Please sign in again.');
  }
  return { email: sess.email, displayName: sess.displayName };
}

/** Check a Google ID token with Google's tokeninfo endpoint. Returns its claims. */
function verifyGoogleIdToken_(idToken) {
  var clientId = PropertiesService.getScriptProperties().getProperty('OAUTH_CLIENT_ID');
  if (!clientId) throw appError_('SERVER_ERROR', 'OAUTH_CLIENT_ID is not set in Script Properties.');

  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken),
    { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw appError_('AUTH_REQUIRED', 'Google sign-in could not be verified. Try again.');

  var c = JSON.parse(res.getContentText());
  var issOk = c.iss === 'accounts.google.com' || c.iss === 'https://accounts.google.com';
  var expOk = Number(c.exp) * 1000 > Date.now();
  var emailOk = (c.email_verified === true || c.email_verified === 'true') && !!c.email;
  if (c.aud !== clientId || !issOk || !expOk || !emailOk) {
    throw appError_('AUTH_REQUIRED', 'Google sign-in could not be verified. Try again.');
  }
  return c;
}

/** Phase 0 allow-list. Phase 1 swaps this for a Members tab lookup. */
function isAllowedEmail_(email) {
  var raw = PropertiesService.getScriptProperties().getProperty('ALLOWED_EMAILS') || '';
  var list = raw.split(',').map(function (s) { return s.trim().toLowerCase(); }).filter(String);
  return list.indexOf(email) !== -1;
}

function purgeExpiredSessions_(sh, now) {
  var last = sh.getLastRow();
  if (last < 2) return;
  var expCol = SESSIONS_HEADERS.indexOf('ExpiresAt') + 1;
  var values = sh.getRange(2, expCol, last - 1, 1).getValues();
  for (var i = values.length - 1; i >= 0; i--) {
    if (new Date(values[i][0]).getTime() < now.getTime()) sh.deleteRow(i + 2);
  }
}

function sha256Hex_(text) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}
