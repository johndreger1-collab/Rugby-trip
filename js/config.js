// config.js: the only values you edit by hand. Both are PUBLIC by design
// (anyone can see them in the page source), so committing them is fine.
// Never put a password, API key or private data in this repo.

export const CONFIG = {
  // Apps Script Web App URL, ending in /exec (Deploy -> Manage deployments).
  API_URL: 'https://script.google.com/macros/s/AKfycby_98EJnbf8-lLpbJdjwzsiWhYnIMSphZ2MG_U-5waW9PqYKASTvJFjXONvJP5LrTidOQ/exec',

  // Google Cloud -> Google Auth Platform -> Clients -> your Web client ID.
  OAUTH_CLIENT_ID: '831729862480-nrs27tlhr2457p67up3ahe9gi5k61atq.apps.googleusercontent.com',

  // Map defaults (Edinburgh city centre).
  MAP_CENTER: [55.9533, -3.1883],
  MAP_ZOOM: 14,

  // Defaults until Settings come from the Sheet (Phase 1).
  WALK_METERS_PER_MINUTE: 80,
  DETOUR_FACTOR: 1.3,
  REFRESH_SECONDS: 20,
  SCORE_THRESHOLDS: { red: 35, amber: 60, lightGreen: 80 },
};

export function isConfigured() {
  return CONFIG.API_URL.startsWith('https://script.google.com/') &&
    CONFIG.OAUTH_CLIENT_ID.endsWith('.apps.googleusercontent.com') &&
    !CONFIG.OAUTH_CLIENT_ID.startsWith('PASTE_');
}
