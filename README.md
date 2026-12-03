# Meal Tracking

A personal meal tracker that runs in your phone's browser. Log what you eat, with calories and macros, and see your totals for each day.

All data stays on your device (in the browser's storage). Nothing is sent to a server and nothing costs money to run.

Live app: https://nuttawutnn.github.io/MealTracking/ and https://nnmeal.nnpages.workers.dev (Cloudflare Workers, deployed from `main`; config in `wrangler.jsonc`, excluded files in `.assetsignore`).

Release 2 (in progress on PR #15): accounts and cloud data on Supabase (`backend.js`, scripts in `supabase/`), AI nutrition estimates.

Design docs (Explore phase): requirements and the signed-off design package (screens, flow, logic, UI, theme, data model) are kept in the project's Claude docs.

## Features so far

- Thai interface, blue theme (light and dark), bottom tab bar: Today, Summary, Plan, Settings
- Log foods with calories, protein, carbs and fat, grouped by breakfast, lunch, dinner and snack
- Daily targets from your TDEE (Settings) with a "From date", so a new target can start next week while past days keep the old one
- One-day special target: tap the target card on Today to set a target for that day only (reset back to the default any time)
- Calorie ring and macro bars on Today: green under 90%, amber 90–105%, red over 105%
- Move between days with the arrows; tap the date to jump back to today
- Tap a food to edit or delete it
- My foods: every food you save is remembered; search as you type and pick to fill the numbers; favourites first; manage in Settings → My foods
- Portion size: enter values per portion and how many portions (for example 1.5)
- Barcode scan: scan a packaged food with the iPhone camera (ZXing, bundled in `vendor/`), or type the number. The app checks My foods first (works offline), then the free Open Food Facts database, and fills the form per serving or per 100 g. Products not found can be typed in and are remembered by barcode
- Summary (สรุป): switch between week (Monday to Sunday) and month. Bar chart of kcal per day coloured by that day's own target (orange under 95%, green 95–105%, red over 105%), with the target line. Accumulated balance: total over or under target across logged days, about how many kg that is (7,700 kcal ≈ 1 kg), and a running-balance chart. Days logged and days protein met. Tap a bar to open that day
- Week plan (แผน): 7 days × 4 meals; add from My foods (favourites first) or a new food; planned kcal vs that day's target; copy last week into empty slots only; remove with ✕. Planned foods show greyed on Today with "กินแล้ว", which logs them at the current time (deleting that log puts the plan item back)
- Meal photos: take or pick a photo, resized to 1080 px JPEG on the phone, shown as a thumbnail
- Back up everything to one file (share sheet on iPhone) and restore it, merging or replacing
- Works offline and can be added to your home screen
- Settings → แอป: clear cached files and reload the latest version (your data stays). New releases also skip Safari's HTTP cache

## Data

IndexedDB database `meal-tracking`, version 2. Stores: `entries`, `foods` (My foods), `photos`, `plans`, `settings`. Upgrading from version 1 keeps existing entries.

## Use it on your phone

Once GitHub Pages is turned on for this repo (Settings → Pages → Deploy from branch `main`, folder `/`), open the site on your phone and choose **Add to Home Screen** (Safari share menu on iPhone, or the ⋮ menu in Chrome on Android).

## Run it on a computer

It's plain HTML, CSS and JavaScript with no build step. Serve the folder with any static server, for example:

```
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Roadmap

Built in sprints (SAP Activate "Realize" phase):

1. Foundation: Thai UI, blue theme, tab bar, database v2, targets (done)
2. My foods quick add, portion size, meal photos (done)
3. Barcode scan with Open Food Facts (done)
4. Weekly summary chart (done)
5. Weekly meal plan (done)
