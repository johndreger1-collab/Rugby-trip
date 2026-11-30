/**
 * Auth.gs: sign-in and sessions.
 *
 * Flow:
 *  1. The page gets a Google ID token from the free "Sign in with Google" button.
 *  2. login() checks it with Google's free tokeninfo endpoint (audience, issuer,
 *     expiry, verified email).
 *  3. login() creates a random session token, stores only its SHA-256 hash in
 *     the Sessions tab (via Data.gs), and returns the raw token to the page.
 *  4. Every other call sends the session token; requireSession_() maps it to an email.
 *
 * Who may sign in: anyone who is a member of a trip, plus the app owners listed
 * in the ALLOWED_EMAILS script property (so the first trip can be created).
 *
 * Script Properties (Project Settings -> Script Properties):
 *   OAUTH_CLIENT_ID  the Web client ID from Google Cloud (public value)
 *   ALLOWED_EMAILS   app owners, comma-separated
 */

var SESSION_CACHE_SECONDS = 300;

function login(caller, payload) {
  var idToken = str_(payload.idToken, 5000, true, 'idToken');
  var claims = verifyGoogleIdToken_(idToken);
  var email = String(claims.email).toLowerCase();

  if (!isKnownUser_(email)) {
    throw appError_('NOT_A_MEMBER', 'Signed in as ' + email + ', but you are not a member of any trip yet. Ask the trip owner to add this email.');
  }

  var displayName = str_(claims.name || claims.given_name || email.split('@')[0], 100, false);
  var days = readSettings_().SessionDays || 30;
  var token = Utilities.getUuid() + Utilities.getUuid(); // 244 random bits
  var hash = sha256Hex_(token);
  var now = new Date();
  var expires = new Date(now.getTime() + days * 24 * 3600 * 1000);

  sessionCreate_({
    TokenHash: hash, Email: email, DisplayName: displayName,
    CreatedAt: now.toISOString(), LastSeenAt: now.toISOString(), ExpiresAt: expires.toISOString()
  });
  CacheService.getScriptCache().put('sess:' + hash,
    JSON.stringify({ email: email, displayName: displayName, expiresAt: expires.toISOString() }), SESSION_CACHE_SECONDS);

  return { token: token, email: email, displayName: displayName, expiresAt: expires.toISOString() };
}

function logout(caller, payload, token) {
  var hash = sha256Hex_(String(token));
  CacheService.getScriptCache().remove('sess:' + hash);
  sessionDelete_(hash);
  return { signedOut: true };
}

/** Action: who the server thinks you are, plus whether you can change Settings. */
function whoAmI(caller) {
  return { email: caller.email, displayName: caller.displayName, isAppOwner: isAppOwner_(caller.email) };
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
    var row = sessionFind_(hash);
    if (row) {
      sess = { email: row.Email, displayName: row.DisplayName, expiresAt: String(row.ExpiresAt) };
      cache.put('sess:' + hash, JSON.stringify(sess), SESSION_CACHE_SECONDS);
    }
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
  if (c.aud !== clientId.trim() || !issOk || !expOk || !emailOk) {
    throw appError_('AUTH_REQUIRED', 'Google sign-in could not be verified. Try again.');
  }
  return c;
}

function sha256Hex_(text) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}
