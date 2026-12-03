# Meal Tracking

A personal meal tracker that runs in your phone's browser. Log what you eat, with calories and macros, and see your totals for each day.

All data stays on your device (in the browser's storage). Nothing is sent to a server and nothing costs money to run.

## Features so far

- Log foods with calories, protein, carbs and fat, grouped by breakfast, lunch, dinner and snack
- Daily totals at the top
- Move between days with the arrows; tap the date to jump back to today
- Tap a food to edit or delete it
- Back up your data to a file, and restore it on another device
- Works offline and can be added to your home screen

## Use it on your phone

Once GitHub Pages is turned on for this repo (Settings → Pages → Deploy from branch `main`, folder `/`), open the site on your phone and choose **Add to Home Screen** (Safari share menu on iPhone, or the ⋮ menu in Chrome on Android).

## Run it on a computer

It's plain HTML, CSS and JavaScript with no build step. Serve the folder with any static server, for example:

```
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Roadmap

1. Food log (done)
2. Daily nutrition summary with targets
3. Meal photos, "my foods" quick add, and barcode scan (Open Food Facts)
4. Weekly meal plan
