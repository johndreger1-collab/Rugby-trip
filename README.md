# Rugby Trip Companion: Phase 0 (setup and spike)

Front end: this repo, served free by GitHub Pages.
Back end: Google Apps Script bound to a Google Sheet (`backend/` holds a copy of the script files).
Everything here is free: no billing account, no paid plan, no Maps API key.

Allow about 45 minutes. Do the steps in order, because later steps need values from earlier ones.

---

## 1. Google Sheet and Apps Script (back end)

1. Create a new Google Sheet named **Rugby Trip App**.
2. **Extensions → Apps Script**. Rename the project to **Rugby Trip API**.
3. Create five script files (the **+** next to "Files" → Script) named `Code`, `Auth`, `Geo`, `Spike`, `Tests`. Paste in the matching `backend/*.gs` file from this repo. Replace the default contents of `Code.gs`.
4. Optional: in **Project Settings**, tick **Show "appsscript.json"**, then paste in `backend/appsscript.json`. This sets London time and V8.
5. Pick **setupSpike** in the function dropdown and press **Run**. Google asks for permission:
   - **Review permissions** → choose your account.
   - On "Google hasn't verified this app", choose **Advanced** → **Go to Rugby Trip API (unsafe)**. It's your own script, so this is expected.
   - Allow.

   The Sheet now has **Sessions**, **SpikeMarkers** (20 made-up test pins) and **SpikeLog** tabs.

## 2. GitHub Pages (front end)

1. Sign in at github.com (a free account is enough) → **New repository** → name it `rugby-trip`. Set it to **Public** (Pages on private repos needs a paid plan) → Create.
2. **Add file → Upload files**. Drag in everything from this folder (`index.html`, `README.md`, `css/`, `js/`, `backend/`) → **Commit**.
3. **Settings → Pages**. Under "Build and deployment", set Source: **Deploy from a branch**, Branch: **main**, folder **/ (root)** → Save.
4. After a minute the page shows your site address: `https://YOUR-USERNAME.github.io/rugby-trip/`. Note it down.

## 3. Google sign-in Client ID (free, no billing)

1. Go to <https://console.cloud.google.com/> → project picker → **New project** → name it `rugby-trip` → Create. If you're offered a billing account or a free trial, skip it. None is needed.
2. Menu → **Google Auth Platform** (older name: "APIs & Services → OAuth consent screen") → **Get started**:
   - App name: `Rugby Trip`. User support email: yours.
   - Audience: **External**.
   - Contact email: yours → Create.
3. **Audience** → leave publishing status as **Testing** → **Add users**. Add both of your Google emails. While the app is in Testing, only these accounts can sign in.
4. **Clients → Create client**:
   - Application type: **Web application**. Name: `GitHub Pages`.
   - **Authorized JavaScript origins**: `https://YOUR-USERNAME.github.io` (no path, no trailing slash).
   - Leave redirect URIs empty → Create.
5. Copy the **Client ID**. It ends in `.apps.googleusercontent.com` and is public, not a secret.

## 4. Connect the two halves

1. In Apps Script → **Project Settings** → **Script Properties** → **Add script property** twice:

   | Property | Value |
   |---|---|
   | `OAUTH_CLIENT_ID` | the Client ID from step 3 |
   | `ALLOWED_EMAILS` | both Google emails, comma-separated |

2. Run **testAll** from the function dropdown, then open **Execution log**. Every line should start with `PASS`.
3. **Deploy → New deployment** → gear icon → **Web app**:
   - Description: `v1`
   - Execute as: **Me**
   - Who has access: **Anyone**. Not "Anyone with a Google account", which breaks the connection from GitHub Pages.

   → Deploy → copy the **Web app URL** (it ends in `/exec`).
4. Open that URL in a browser. You should see `{"ok":true,"data":{"status":"up",...}}`.
5. In GitHub, open `js/config.js` → pencil icon → paste the `/exec` URL into `API_URL` and the Client ID into `OAUTH_CLIENT_ID` → **Commit changes**. Wait 1-2 minutes for Pages to update.

**Changing the script later:** use **Deploy → Manage deployments → pencil → Version: New version → Deploy**. This keeps the same `/exec` URL. "New deployment" would create a new URL, and `config.js` would need updating.

## 5. Run the spike on both phones

Open `https://YOUR-USERNAME.github.io/rugby-trip/` on both phones: one iPhone in Safari, one Android in Chrome. Use mobile data rather than Wi-Fi for at least one run.

| Test | What to do | Pass |
|---|---|---|
| S0 | Runs by itself on load | Green PASS with a round-trip time |
| S2 | Tap **Sign in with Google** and pick your account | Your email shows top right |
| S3 | Runs after sign-in | Map tiles + 20 numbered pins within ~3 s |
| S1 | **Get my location**, then allow | Coordinates appear and a blue dot shows on the map |
| S5 | **Geocode 5 pubs**, then **Walking time** | Purple pins 1-5 sit on the right buildings. Note how many are off |
| S6 | Count "3, 2, 1" and both tap **Write 10 at once** | Each phone shows 10/10. The log grew by 20 |
| S7 | On phone A, tap **Write 1 row**. Watch phone B | Phone B's S7 turns PASS within ~30 s |
| S4 | Tap each **Route** button. Count the stops Google shows. Try in the Maps app and in the phone browser | Mark it worked/failed and note the most waypoints that worked |
| S8 | Try Walk / View / Nearby. In Google Maps, **Share** a pub and paste that link. Then paste a full link from the address bar of a desktop browser | Each opens the right place. The pasted link puts an **L** pin on the right spot |

Then tap **Copy results** on each phone and paste both reports into the build chat.

**Known in advance for S4:** Google's documentation says phone browsers may accept only **3** waypoints, while the Maps app and desktop accept about 9. The spike shows what your phones actually do. The route builder splits routes into legs to match.

## Troubleshooting

- **S0 "Could not reach the server"**: Who has access isn't **Anyone**, or `API_URL` isn't the `/exec` URL.
- **Sign-in button missing or "origin not allowed"**: the Authorized JavaScript origin doesn't exactly match `https://YOUR-USERNAME.github.io`.
- **"not on the list"**: the email isn't in `ALLOWED_EMAILS`, or isn't a test user in Google Auth Platform.
- **"Missing tab"**: run `setupSpike` again.
- **Changes not showing**: GitHub Pages takes 1-2 minutes. Reload the page, or close and reopen the tab.

## Files

| File | Purpose |
|---|---|
| `index.html` | Spike page (replaced by the real app shell in Phase 2) |
| `css/styles.css` | Mobile-first styles and pin colours |
| `js/config.js` | Public settings: `/exec` URL and Client ID |
| `js/api.js` | The only code that calls the back end |
| `js/auth.js` | Sign in with Google + session token |
| `js/geo.js` | Distances, "~" walking estimates, phone location |
| `js/links.js` | Every Google Maps link, including route splitting |
| `js/map.js` | All Leaflet map code |
| `js/spike.js` | Spike tests (deleted after Phase 0) |
| `backend/Code.gs` | API router, errors, lock helper |
| `backend/Auth.gs` | Token verification and sessions |
| `backend/Geo.gs` | Geocoding, walking time, Maps link resolving |
| `backend/Spike.gs` | Spike-only actions (deleted after Phase 0) |
| `backend/Tests.gs` | Tests to run in the Apps Script editor |
