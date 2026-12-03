# Tests

`e2e.js` runs the Unit Testing (UT) and System Integration Testing (SIT) scenarios in a real Chromium browser at iPhone size.

```
npm i -g playwright   # if Playwright is not installed
node tests/e2e.js [output-folder]
ONLY='SIT-0[1-3]' node tests/e2e.js   # run some scenarios only
```

- Each scenario starts with an empty app (fresh browser profile).
- Open Food Facts is mocked, and the camera is a fake video of an EAN-13 barcode, so the tests need no internet.
- Results go to `results.json` in the output folder; a failing scenario also saves a screenshot.
