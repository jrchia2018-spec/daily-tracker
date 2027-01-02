# Daily Tracker

A personal PWA (progressive web app) for daily tracking: meals & nutrition, water, sleep, runs & gym sessions, weight progress, and an automated daily news briefing. No accounts, no backend — all data stays on your device in browser storage.

Live at: https://jrchia2018-spec.github.io/daily-tracker/

## Features

- **Home** — calorie ring (remaining vs target; burned kcal shown for info, not credited to the budget), bars for protein/carbs/fat/fibre/sodium/water, daily summary (sleep, burn, rule-based suggestions), a catch-up card flagging under-logged recent days, weekly activity strip, and the day's top headline.
- **Meals** — the input hub, browsable by date so past days can be backfilled:
  - **Paste from Claude** (primary input): paste `name | kcal | protein | carbs | fat | fibre | sodium | water` lines (the water column is optional) from a macro-estimating chat.
  - Search across built-in basics, a Singapore hawker database (local names + aliases like `ckt`, `cai png`), the owner's personal food list (owner's phone only; weighed foods like "Chicken, 100g" are per 100 g so the grams box rescales them), and [Open Food Facts](https://world.openfoodfacts.org) for branded items; grams rescale everything. A food whose name states its own weight ("Chicken kebab, grilled, 180g", "Milo peng (~450ml)") opens with that weight in the Amount box, so changing it rescales the macros too (not when the weight is one ingredient's, like "20g jam", or the name holds several). Anything you've logged before shows as **Saved**; a saved food you no longer want suggested can be **forgotten** (logging it again brings it back). Changing a food's figures from search is **permanent** (with a restore button); changing them on an entry in the day's log is a **one-off** for that entry.
  - Frequent foods, servings (½ / 1 / 2 / 3), quick-add, full manual entry.
  - **Water** quick-logging (+1 cup = 300ml / +500ml / custom), the **morning check-in** (sleep score, sleep time, steps, optional nap) and a **supplement checklist** (the owner's fixed stack; guests build their own) — all bound to the date being viewed.
- **Train → Other** — anything with no distance to track (a hike, a swim) logged by its active calories alone; a walk or hike can carry its steps so the day's step count doesn't pay for them twice.
- **Train → Plan** — a 7-day × 3-slot planner (morning / afternoon / night) with clash warnings, and a pace-to-treadmill-speed slider for everyone (with jump buttons for a plan's zones and paces when a plan is on); a slot shows ✓ once the session is logged. A day with no training possible can be blocked from any of its slots: it shows "Can't train", whatever was planned there comes off it, and a race plan lists those sessions as not placed yet. On the owner's phone it carries their half-marathon plan (sub-1:50, 21 Mar 2027): each session written out on Home, a race panel listing the week's sessions as actually planned, paces and rules, and weekly targets that follow the plan, plus a counter of how many km short or ahead the week is against the runs planned so far. Friends can switch on a copy of it from the same tab, or load a plan of their own from a file sent to them privately: it stays on their phone and is never in this repo.
- **Train → Runs** — distance, then total time or average pace (each fills the other), outdoor or treadmill, optional active calories, average heart rate and notes (pre-filled with the planned session on plan days), and optional **sets and rests** for intervals (a set: distance, pace, heart rate; a rest: time and heart rate; "Repeat last" copies the last set and its rest; tap Set/Rest to switch a row; strides are one row, how many and seconds each, and on a day whose planned easy run has strides they're filled in (from Garmin, the short fast laps are gathered into that row, or it's assumed when the laps don't show them); they fill distance and time if those are blank); a guard against typing the pace as the time, weekly mileage plus an 8-week chart. Tap a run to edit it.
- **Train → Gym** — one-tap push / pull / legs logging with optional active calories. Tap a session to edit it.
- **Progress** — weight and waist cards, a sleep hall of fame (every night scored a perfect 100, with how long it lasted), targets (Mifflin-St Jeor + activity factor; auto mode blends in *observed* expenditure; fibre, sodium and water you set yourself stay put), and a visual weekly review: 7-day intake chart against target, meters for calories/protein/sodium/sleep, protein and water tick rows, eaten vs burned (resting base + digestion + steps + workouts — information only, never added to the budget), training and check-in stats.
- **Progress → Garmin** — connect a free [intervals.icu](https://intervals.icu) account (which Garmin syncs to) with its athlete ID and API key, and the morning check-in fills itself: sleep time and score, and the steps of days already over. Only empty boxes are filled. New workouts wait on Home and Train for a tap to review: outdoor runs with Garmin's pace, heart rate and laps as sets and rests (a lap slower than 12:00/km is a rest); treadmill runs with their time, calories and heart rate, overall and per lap, opening the run form for the belt's pace (the watch can only guess distance indoors); gym sessions, hikes and the rest. Garmin's total calories become active calories by taking off the resting share. The key stays in that phone's storage and never goes into a backup file.
- **Skincare** — the daily routine (morning on training/rest days, evening with tonight's variant highlighted) and an optional spot tracker.
- **News** — automated daily briefing (global + Singapore + word of the day), published to `news/reports/` by a scheduled cloud agent at 7am SGT (9am retry). The tab shows today, yesterday and the day before. A report that has loaded once stays on the phone (the last seven), and a failed load is shown apart from a report that isn't out yet. See `news/AGENT.md` for the pipeline runbook.
- Works offline after first load (service worker). **Progress → Data → Back up** sends a backup through the phone's share menu (to Google Drive, a chat with yourself, etc.); **Import** restores it on any phone. Home nudges after a week without one.

## Sharing it with friends

Anyone can open the link and use it — each phone keeps its own data, and nobody can see anyone else's. The phone that already held data when sharing was added (6 Oct 2026) is the **owner's**: it keeps the personal food list, the fixed supplement stack and the flat 1600 kcal resting burn. Every other install is a **guest**: general food databases only, their own supplement list, and a resting burn worked out from their own profile. Restoring a backup carries the owner/guest status with it.

## Run locally (Windows, no installs needed)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\serve.ps1 -Port 8765
```

Then open http://localhost:8765 in a browser.

## Put it on your phone

PWAs must be served over **HTTPS** to be installable, so host the folder on any free static host:

1. **GitHub Pages** (recommended): create a repo, push these files, enable Pages → your app is at `https://<user>.github.io/<repo>/`.
2. On **Android (Chrome)**: open the URL → menu (⋮) → *Add to Home screen* → *Install*.
3. On **iPhone (Safari)**: open the URL → Share → *Add to Home Screen*.

Opened in a browser before setup, the app shows these steps itself (tailored to Android or iPhone, with one-tap install where Chrome offers it) ahead of the setup questions.

Data is stored per-device (localStorage). When you switch phones, use **Progress → Back up** on the old device and **Import** on the new one. On iPhone, add it to the Home Screen *before* logging anything and only use it from there — the Home Screen app and Safari keep separate data.

## Project layout

```
index.html            app shell + tab bar
css/style.css         all styling (dark + light themes)
js/app.js             views, modals, rendering
js/store.js           state + localStorage persistence + date helpers
js/targets.js         BMR/TDEE, macro targets, weekly adaptive recalculation
js/food.js            Open Food Facts search client
js/foods.js           built-in food search (basics + SG + personal list + aliases)
js/foods-sg.js        Singapore hawker/local food database
js/foods-my.js        personal food list (per portion; weighed foods per 100 g)
js/hm-plan.js         the owner's half-marathon plan (the single source of truth for it)
js/garmin.js          Garmin sleep and steps through intervals.icu (key kept out of app state)
sw.js                 service worker (offline cache)
manifest.webmanifest  PWA install metadata
tools/serve.ps1       tiny PowerShell static server for local dev
tools/backup-repo.ps1 dated snapshots of this repo, plus the phone's data backups, to OneDrive and Google Drive
news/AGENT.md         runbook for the automated morning-briefing agent
news/reports/         one JSON report per day (the app reads these directly)
news/state/           the briefing agent's memory between runs
news/state/archive/   older state moved out by the pruning rule (runs do not read it)
```
