# Rugby Trip Companion

## v12.1: plan a route for me

Front end only: **no Apps Script changes, no redeploy.** GitHub Pages updates on its own (give it a minute, then reload; the top bar shows **v12.1**).

On the **Route** tab, tap **✨ Plan a route for me** (or **✨ Plan for me** under an existing route). The app builds a crawl from your places and shows it with walking times and arrival times. Tap **Change start, finish, stops, walk…** to adjust:

- **Start:** where you are, the lodging, or a place (which becomes stop 1).
- **Finish:** a loop around here, or *on the way to* the ground, home, or a place. "On the way" picks stops that add only a few minutes to the walk and never double back.
- **Stops** (3–8), **longest walk between stops** (~5–20 min), **kinds of place**, **keep food in the mix** (never 3 drink stops in a row), **favour places we haven't been**, **easy to get into** (on by default on match day).
- **Leave at** and **time at each stop** give the timeline. Ending at the ground before kickoff, it cuts stops so you arrive at least 30 min before kickoff.

It favours places you rated highly, then ones you're both keen on, then new ones. **🔀 Shuffle** gives a different plan. Then **Save as a new route**, **Replace the stops** in the current route (with Undo), or **Add to the end**. Replace and add work offline too; a new route needs signal.

Times are estimates from straight-line distance, like the rest of the Route tab.

## v12: offline mode

The site is already updated on GitHub. **Update Apps Script too:** it lets the server spot a change that was sent twice, and keep the time you actually tapped.

**A. Apps Script.** Replace **`Data`** and **`Tests`** (from `backend/`) → run **testAll** (about 167 PASS) → **Deploy → Manage deployments → pencil → New version**.

**B. What works with no signal** (the top bar shows **v12**)

| | Offline |
|---|---|
| Opening the app | ✓ Opens from the phone, almost instantly, with the trip as it was last saved. With signal it does the same, then refreshes in the background |
| Map | ✓ Pins, your blue dot (GPS needs no data), filters, Nearby. **Map tiles show only for areas you've already looked at**, so browse your area once with signal before you go out |
| List, place cards, Prev / Next, route, rhythm warning, "~min" estimates | ✓ |
| +Pint / +Whisky / +Other / +Food, mood, Check in, Mark Been, Skip, Undo | ✓ Shown at once, sent later. Each keeps the time you tapped |
| Want to try, ratings | ✓ Your score shows at once ("Saved on this phone"); the blended score is finalised when it sends |
| Route: reorder, visited, add/remove stops, Undo, shorter-order suggestion | ✓ Sent later. If your mate changed the route meanwhile, your edit is redone on top of theirs |
| Adding/editing places, imports, settings, exact Google times, Get Me Home's exact time, recap | ✗ These need signal and say so ("You are offline…") |
| Opening Google Maps for directions | Depends on Google Maps' own offline maps |

**The top bar:** **⚠ Offline · 3 waiting** while there's no signal, then nothing once everything's sent (with "✓ Back online: sent 3 saved changes"). Changes wait on the phone even if you close the app. Signing out with unsent changes asks first.

**How it's safe:** every queued change carries its own ID, and the server stores an ID only once. So if the signal drops just after a pint is saved, the resend doesn't log a second one.

**Check it:** open the app with signal and look around the map → airplane mode → close and reopen the app (it should open) → log a pint, mark a stop visited, rate somewhere → the top bar says "⚠ Offline · 3 waiting" → turn airplane mode off → within about 20 seconds it's sent, and your mate sees the pint at the time you tapped it.

---

## Phase 7 (v1.1) update

The site is already updated on GitHub. You only update Apps Script.

**A. Apps Script.** Allow about 5 minutes.

1. Replace the contents of **`Data`**, **`Code`**, **`Geo`** and **`Tests`** with the versions in `backend/` (open each file on GitHub → **Raw** → copy all). `Auth` and `Spike` are unchanged.
2. Save. Run **testAll**: about 160 lines, all `PASS`. Exact walking times use Google's free directions look-ups (a few per test run).
3. **Deploy → Manage deployments → pencil → Version: New version → Deploy.**

**B. Check it** (incognito the first time). The top bar should show **v11**.

| Feature | Where / what to expect |
|---|---|
| **Search nearby in Google Maps** | ＋ Add place → under "3. Paste a Google Maps link": **🍺 Pubs / 🥃 Whisky bars / 🍽 Restaurants / …** opens Google Maps' search around you. Open a place → Share → Copy link → paste it in the same box |
| **Pacing nudges** (off until switched on) | Trip → ⚙ Settings → **Pacing nudges** → tick "Show pacing nudges", then Save (app owners). Then, on the Map and List: **"Food stop?"** after your set number of drinks since you last ate (or mood *Feeling it*), with the nearest food. Mood **Time to eat** switches the map to food places. **Winding down** (or after the wind-down hour) suggests a whisky bar close by and **🏠 Get me home**. **Not now** hides a nudge for 45 minutes. They're suggestions only and never hide anything |
| **Exact walking times** | Route tab → **⏱ Exact times from Google** shows each leg as "↓ 7 min walk (Google)", with a total. 🏠 Home → **⏱ Exact time from Google**. Any change to the route puts the "~" estimates back until you ask again |
| **Shorter route suggestion** | Route tab: when the order zig-zags, a dashed card says "💡 A shorter order saves ~N min" and lists the new order. Your visited and next stops stay put. **Use this order** or **Keep mine**. Check the food stops still land sensibly afterwards |
| **Trip recap & history** | Trip → **📜 Recap & history** → pick any of your trips: top places, awards (best Guinness, whisky, food, atmosphere, value, music, rugby-friendly), pint prices, "everyone would go back", split decisions, "not again", and each person's tally. **📤 Share / 📋 Copy** for the group chat |
| **Add to Home Screen** | iPhone (Safari): Share → **Add to Home Screen**. Android (Chrome): ⋮ → **Add to Home screen** / **Install app**. It opens full-screen with the rugby-ball icon |

**Home-screen app and sign-in:** the home-screen app keeps its own storage, separate from the browser, so you sign in once more there. If Google sign-in doesn't complete from the home-screen icon on your phone, tell me; I can make the icon open in the normal browser instead.

---

## v10.1: browse places without closing the card

Site only, so there's no Apps Script change. The top bar shows **v10.1**.

| Where | What's new |
|---|---|
| Any place card (from the List, the Map or a route) | **‹ Prev / Next ›** at the top with "3 of 30", plus **Next: name ›** at the bottom. It walks the places in the order the List shows them, keeping your filters and sort. On a computer, the ← → arrow keys work too |
| Rate form | **Save & next place ›** saves your rating and opens the next place's card |
| Trip → 📍 Pins to check | **▶ Check them one by one**: drag if needed → **✓ Confirm & next** (saves in the background, so there's no wait) or **Skip ›**, with **View in Google Maps** to double-check. Tapping one pin's **Check pin** starts the run there |

---

## Phase 6 update (trip tools, settings, colour-blind option)

The site is already updated on GitHub. You only update Apps Script.

**A. Apps Script.** Allow about 5 minutes.

1. Replace the contents of **`Data`**, **`Code`** and **`Tests`** with `backend/Data.gs`, `backend/Code.gs` and `backend/Tests.gs` from this repo (open each file on GitHub → **Raw** → select all → copy). `Auth`, `Geo` and `Spike` are unchanged.
2. Save. Run **testAll**. Every line should say `PASS` (about 150 checks). The Phase 6 test imports the Edinburgh seed list into a test trip, so it takes about a minute: it looks up 29 places with Google. It deletes the test trip at the end.
3. **Deploy → Manage deployments → pencil → Version: New version → Deploy.**

**B. Check it on both phones** (incognito the first time). The top bar should show **v10** and a **🏠 Home** button.

| Check | Expect |
|---|---|
| **Trip** tab → **✎ Edit trip** (owner) | Set the kickoff date and time, the venue and the lodging. "Set location" lets you search an address, tap **Use where I am now**, or drag the pin |
| **🏠 Home** (top bar, any tab) | Your lodging with "~N min walk (estimate)", **Walk me home** and **Public transport**, plus the nearest station or tram stop. With no lodging set, the owner gets a **Set the lodging** button |
| Within 6 hours before kickoff (or Trip → Display → **Preview match-day mode**) | A blue **🏉 Match day · kickoff in 1 h 40 min** banner on the Map and List, plus chips **🏟 Near the ground** and **🚪 Easy to get into** (hides places tagged queue risk or ticket only). The List shows hours notes in full and flags queue / cash / ticket tags |
| Trip → **Import places** → Edinburgh → **Import seed list** | Takes up to a minute. "Added 29 places…", and they all appear in **📍 Pins to check**. If the trip had no venue, Murrayfield becomes it |
| **📍 Pins to check** → **Check pin** | Drag if needed → Confirm. It drops off the list |
| Trip → Import → paste or choose a CSV | Only Name and Category are required. Places already in the trip are skipped; rows with problems are listed with the reason |
| Members → **Remove** (owner) | The member is removed from the trip. Their ratings stay |
| Trip → **⚙ Open settings** | App owners can change score bands, walking speed, Nearby, refresh time, match-day window, currency and tag lists. Bad values are refused with a reason. Everyone else sees them read-only |
| Settings → **Rating questions** | Pick a category: rename, reweight (2 = counts double), switch off, or **＋ Add question**, then Save. The next rating uses the new questions; old ratings keep their answers |
| Trip → Display → **Colour-blind friendly** (or the Map's **🎨 Key**) | Score colours switch from red → green to orange → purple, on this phone only. The key explains every pin mark |

---

## Phase 5 update (route builder)

The site files are now pushed straight to GitHub, so there's nothing to upload. You only update Apps Script.

**A. Apps Script.** Allow about 5 minutes.

1. Replace the contents of **`Data`**, **`Code`** and **`Tests`** with `backend/Data.gs`, `backend/Code.gs` and `backend/Tests.gs` from this repo. On GitHub: open the file → **Raw** → select all → copy. `Auth`, `Geo` and `Spike` are unchanged.
2. Save. Run **testAll**: every line should say `PASS` (about 125 checks).
3. **Deploy → Manage deployments → pencil → Version: New version → Deploy.**

**B. Check it on both phones** (incognito the first time). The top bar should show **v9**, and the tab bar now has **Map · List · Route · Trip**.

| Check | Expect |
|---|---|
| **Route** tab → **＋ Create a route** | Name it, e.g. "Saturday crawl" |
| **＋ Add stops** | The places, nearest first. Tap several; each shows ✓ once it's on the route |
| Four pubs or bars in a row | A yellow warning: "Stops 1–4: 4 drink stops in a row, no food" |
| **↑ / ↓** on a stop | It moves at once. A food stop between the drinks clears the warning |
| Between stops | "↓ ~6 min walk", and a total at the top. All estimates |
| **Next stop** card → **✓ Visited** | That stop gets a ✓ and fades; the next one becomes the Next stop |
| **✕** on a stop → **Undo** | The stop is removed, then comes back in the same place |
| Any place card → **＋ Add to route** | It's added at the end ("as stop N"); the button changes to "On … (stop N) · remove" |
| **🗺 View on map** | A dashed line between stops (straight lines, so approximate), numbered stops, the next stop in orange, visited ones with a ✓ |
| **Open in Google Maps** | Walking directions from where you are through the unvisited stops. Over 9 stops, it offers legs ("Leg 1: you → Pub 5") to open one after another |
| **Both of you reorder or add at the same moment** | The second phone shows "Your mate changed this route a moment ago. Your change was added to theirs." Neither change is lost |
| Your mate edits the route | It updates on your phone within about 20 seconds |
| ✎ / ＋ / 🗑 at the top | Rename, add another route, or delete one. The places themselves are never deleted |

---

## Phase 4 update (live sync, nearby, check-ins)

**A. Apps Script.** Allow about 5 minutes.

1. Replace the contents of **`Data`**, **`Code`** and **`Tests`** with the new `backend/Data.gs`, `Code.gs` and `Tests.gs`. `Auth`, `Geo` and `Spike` are unchanged.
2. Save. Run **testAll**: every line should say `PASS` (about 110 checks).
3. **Deploy → Manage deployments → pencil → Version: New version → Deploy.**

**B. GitHub.** As before: unzip, select everything inside `rugby-trip-app`, **Add file → Upload files**, commit. There's no `config.js` in the zip.

**C. Check it on both phones.** The top bar should show **v8**.

| Check | Expect |
|---|---|
| **Want to try?** (fixes the Phase 3 lag) | The number lights up as soon as you tap. Tap several quickly: the last one sticks. Saving happens in the background |
| Phone A adds a place, or rates, or checks in | It appears on phone B **within about 20 seconds**, without tapping ↻ |
| Card → **✓ Mark Been** | The status turns Been at once. The toast has **Undo** |
| Card → **✗ Skip** | The status is Skipped, and the pin and row fade. **↺ Undo skip** on the card brings it back |
| Chips **📍 ~5 / ~10 / ~15 min** | Only places within that estimated walk. The List sorts nearest first; the Map shows a dashed circle around you. **Anywhere** turns it off |
| Map → **✓ Check in** | Your nearest places at the top. Tap one to check in. Below: **+Pint / +Whisky / +Other / +Food**, and your mood |
| **Trip** tab → Drinks, food and mood | Both of you: tonight's counts, the last drink ("25 min ago") and mood. Your mate's taps show up within about 20 seconds |
| Any tap you regret | The toast's **Undo**. Nothing is ever deleted: an undo is a new row that cancels the old one |
| Airplane mode for a minute | **⚠ Offline, retrying** in the top bar. It clears when you're back online |
| Switch to another app | The app stops refreshing until you come back, then refreshes at once |

**How the 20-second refresh works:** while the app is open and on screen, each phone makes one small "anything new?" call every `RefreshSeconds` (Settings tab, default 20). The places only reload when something actually changed. For two phones over an 8-hour day that's about 3,000 calls each, well within the free Apps Script limits.

**New check-in type:** `UNDO` (Value = the CheckInID it cancels). It isn't in the original spec; it's what makes Undo possible while keeping CheckIns append-only.

---

## Phase 3 update (ratings)

**A. Apps Script.** Allow about 5 minutes.

1. Replace the contents of **`Data`**, **`Code`** and **`Tests`** with the new `backend/Data.gs`, `Code.gs` and `Tests.gs`. `Auth`, `Geo` and `Spike` are unchanged.
2. Save. Run **testAll**: every line should say `PASS` (about 95 checks).
3. **Deploy → Manage deployments → pencil → Version: New version → Deploy.**

**B. GitHub.** As before: unzip, select everything inside `rugby-trip-app`, **Add file → Upload files**, commit. There's no `config.js` in the zip.

**C. Check it on both phones.** The top bar should show **v7**.

| Check | Expect |
|---|---|
| Open a pub → **★ Rate** | 10 questions from the Criteria tab, each with 1 Poor / 2 OK / 3 Good / 4 Great / Skip. The score at the top updates as you tap |
| Answer 3 questions, skip the rest | The score uses only the 3 you answered. "Noise comfort" says 4 = easy to talk |
| Would you go back? / Pint price / Notes → Save | "Saved: your score N". The card shows your line: score · go back · pint £ · "note". Status turns **Been** |
| Your mate rates the same pub | After ↻ on your phone: both lines, and the big number is the average of the two |
| Your scores 30+ apart | **⚡ Split decision** on the card, and "⚡ split" in the list |
| **Both / Mine / (mate's name)** chips | Pins and list badges switch between the average, your score and your mate's. Map and List stay in sync |
| **★ Edit my rating** | Your answers are filled in. Change one → Save correction. Your score updates; it replaces your earlier rating of that visit |
| **＋ New visit** | A blank form for a second visit. Your latest visit becomes your score |
| An unvisited place → **Want to try? 1–4** | Tap a number (tap again to clear). Its grey pin shows the group's average |
| Stadium / station | No Rate button |

**Changing the questions:** edit the **Criteria** tab. Change a Label or Weight, set Active to FALSE to hide a question, or add a row (Category, CriterionKey, Label, Weight, TRUE, SortOrder). The app picks up changes within about 5 minutes, or after an app reload.

---

## Phase 2 update (map, list, places)

The site's front page is now the real app. The spike test page moves to `spike.html`, and the Trip tab links to it under "Diagnostics".

**A. Apps Script (back end).** Allow about 5 minutes.

1. Replace the contents of **`Code`**, **`Geo`** and **`Tests`** with the new `backend/Code.gs`, `Geo.gs` and `Tests.gs`. `Data`, `Auth` and `Spike` are unchanged.
2. Save. Run **testAll**: every line should say `PASS`.
3. **Deploy → Manage deployments → pencil → Version: New version → Deploy.**

**B. GitHub (front end).** The zip doesn't contain `js/config.js`, so your settings are safe.

1. Unzip, open the `rugby-trip-app` folder, and select **everything inside it**: `index.html`, `spike.html`, `README.md`, and the `css`, `js` and `backend` folders.
2. In your repo: **Add file → Upload files** → drag them all in → **Commit**. GitHub keeps the folders and replaces files with the same name.
3. Wait for the green tick in **Actions**.

**C. Check it on both phones** (private tab the first time). The top bar should show **v6**.

| Check | Expect |
|---|---|
| Sign in | You land on the Map with your Edinburgh trip in the top bar |
| ＋ Add place → **Search** "The Bow Bar" | Up to 3 matches. Pick one, drag the pin onto the door, choose **Whisky Bar**, tick a tag, Save. A grey "–" pin appears (grey = not rated yet) |
| ＋ Add place → **Drop a pin** | A yellow "Tap the map" banner. Tap a spot, name it, Save |
| ＋ Add place → **Paste link** | In Google Maps: open a pub → Share → Copy link → paste → the name fills in → Save |
| Tap a pin | Card with category, area, status (Want), **"~N min walk (estimate)"**, hours note ⚠, tags, notes |
| Card → **Go** / **View in Google Maps** | Opens Google Maps in a new tab. Coming back, the app is still there |
| Card → **Edit** | Change notes → Save → the card shows the new notes |
| Card → **Move pin** | Drag → Confirm. The pin moves |
| **List** tab | The same places, with the same filter chips. Sort by Best score / Nearest / Status / Name |
| Filter chips | Tap **Pub** on the Map. The List shows only pubs too. Tap again to clear |
| **Phone A adds a place → phone B taps ↻** (or switches apps and back) | The new place appears on B. Automatic refresh every 20 s comes in Phase 4 |
| Both edit the **same place's notes**, then both Save | The second one gets "Your mate changed this place a moment ago", and nothing is lost |
| **Trip** tab | Trip details, members, add member (owner), new trip, sign out, diagnostics |

Not in this phase yet: Rate (Phase 3), Mark Been / Skip / check-ins / auto-refresh / Nearby radius (Phase 4), Route (Phase 5), Get Me Home and seed import (Phase 6).

---

## Phase 1 update (data layer)

Do this if you already finished the Phase 0 setup below. Allow about 15 minutes.

**A. Apps Script (back end)**

1. Open your Sheet → **Extensions → Apps Script**.
2. Add a new script file named **`Data`** and paste in `backend/Data.gs`.
3. Replace the contents of **`Code`**, **`Auth`** and **`Tests`** with the new `backend/Code.gs`, `Auth.gs` and `Tests.gs`. `Geo` and `Spike` are unchanged.
4. Press **Save** (the disk icon).
5. Pick **initSpreadsheet** in the function dropdown → **Run**. Approve if asked. It creates the Trips, Members, Places, Ratings, CheckIns, Routes, Criteria, Settings and Seed tabs, and fills in the default criteria, settings and the Edinburgh seed list. It's safe to run again.
6. Run **testAll** → open **Execution log**. Every line should start with `PASS`. The test makes a trip with made-up `@test.invalid` accounts and deletes it again at the end.
7. **Deploy → Manage deployments → pencil icon → Version: New version → Deploy.** Without this, the website keeps running the old code. Don't use "New deployment", because that changes the URL.

**B. GitHub (front end)**

Upload these files to the same folders, replacing the old ones. **Don't upload `js/config.js`.**

| File | Folder |
|---|---|
| `index.html` | top level |
| `js/spike.js`, `js/map.js`, `js/geo.js` | `js` |

**C. Check it**

Open the site in a private tab. The title should say **v5 · Phase 1**. Sign in. The new **P1** card runs by itself and should say PASS. Then:

1. Tap **Create Edinburgh trip**. This is your real trip, not a test one.
2. Enter your mate's Google email and name → **Add member**. They can now sign in without being on `ALLOWED_EMAILS`. They still need to be a test user in Google Auth Platform → Audience.
3. Look at the Sheet: the trip is on **Trips**, and you both appear on **Members**.

**Who can sign in now:** anyone who is a member of a trip, plus the emails in `ALLOWED_EMAILS`. Those emails are now the "app owners", who can also change Settings.

---

# Phase 0 (setup and spike)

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
| `index.html` | The app: app bar, Map / List / Trip screens, tab bar |
| `spike.html` | Spike test page (diagnostics) |
| `css/app.css` | App layout: screens, tab bar, sheets, chips, list, badges |
| `js/app.js` | Start-up, sign-in, tabs |
| `js/store.js` | Shared state: trip, places, filters, Nearby, location, check-ins, 20-second live sync |
| `js/ui.js` | DOM helpers: safe element builder, toasts, bottom sheets, chips |
| `js/map-screen.js` | Map screen: pins, filters, ＋ Add place, locate |
| `js/list-screen.js` | List screen: sorting and filters |
| `js/trip-screen.js` | Trip screen: details, members, switch/create trip, sign out |
| `js/filters.js` | Both / Mine / Mate switch and category chips, shared by Map and List |
| `js/place-card.js` | Place card (Rate, Go, View in Google Maps, Edit, Move pin, Want to try) and score badge |
| `js/place-form.js` | Add place three ways, edit details, move pin |
| `js/rate-form.js` | Rating form built from the Criteria tab, with live score |
| `js/checkin.js` | Check in sheet (where are you), drink/food buttons, mood, tally |
| `js/route-screen.js` | Route tab: stops, reorder, visited, rhythm warning, walking estimates, Google Maps legs |
| `js/home.js` | Get Me Home sheet |
| `js/trip-edit.js` | Owner's trip editor and the location picker (search / my location / drag) |
| `js/matchday.js` | Match-day banner and countdown |
| `js/import.js` | Seed list and CSV import |
| `js/settings-screen.js` | Settings and the rating-question editor |
| `js/colour-key.js` | Colour key and the colour-blind palette switch |
| `js/pacing.js` | v1.1 pacing nudges (food stop, time to eat, winding down) |
| `js/recap.js` | v1.1 trip recap ("best of") and history |
| `manifest.webmanifest`, `icons/` | Add to Home Screen: app name, colours and icons |
| `sw.js` | Offline mode: keeps the app's files, Leaflet and the map tiles you've viewed |
| `js/outbox.js` | Offline mode: the queue of changes waiting for signal |
| `css/styles.css` | Mobile-first styles and pin colours |
| `js/config.js` | Public settings: `/exec` URL and Client ID |
| `js/api.js` | The only code that calls the back end |
| `js/auth.js` | Sign in with Google + session token |
| `js/geo.js` | Distances, "~" walking estimates, phone location |
| `js/links.js` | Every Google Maps link, including route splitting |
| `js/map.js` | All Leaflet map code |
| `js/spike.js` | Spike tests (used by spike.html) |
| `backend/Code.gs` | API router, errors, lock helper |
| `backend/Data.gs` | All spreadsheet access: tabs, defaults, trips, members, places, settings, sessions |
| `backend/Auth.gs` | Google sign-in check and session tokens |
| `backend/Geo.gs` | Geocoding, walking time, Maps link resolving |
| `backend/Spike.gs` | Spike-only actions (deleted after Phase 0) |
| `backend/Tests.gs` | Tests to run in the Apps Script editor |
