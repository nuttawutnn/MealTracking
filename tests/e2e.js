// Unit Testing (UT) and System Integration Testing (SIT) for the meal app.
// Run: node tests/e2e.js [outDir]   (needs Playwright with Chromium; no other dependencies)
// Each scenario runs in a fresh browser profile at iPhone size (390x844), Asia/Bangkok time.
// Open Food Facts is mocked, the camera is a fake video of an EAN-13 barcode.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');

const ROOT = path.join(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'meal-tests'));
fs.mkdirSync(OUT, { recursive: true });
const PORT = 8790;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

// ---------- fake camera: EAN-13 8850999220000 as a Y4M video ----------
function ean13Bits(code) {
  const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
  const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
  const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
  const P = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
  let bits = '101';
  for (let i = 0; i < 6; i++) bits += (P[+code[0]][i] === 'L' ? L : G)[+code[i + 1]];
  bits += '01010';
  for (let i = 7; i < 13; i++) bits += R[+code[i]];
  return bits + '101';
}
function makeBarcodeVideo(file, code) {
  const W = 640, H = 480, bits = ean13Bits(code), w = 4, x0 = Math.floor((W - bits.length * w) / 2);
  const y = Buffer.alloc(W * H, 255);
  for (let r = 160; r < 320; r++) for (let i = 0; i < bits.length; i++) if (bits[i] === '1') y.fill(0, r * W + x0 + i * w, r * W + x0 + i * w + w);
  const uv = Buffer.alloc((W / 2) * (H / 2) * 2, 128);
  const frames = [];
  for (let f = 0; f < 10; f++) frames.push(Buffer.from('FRAME\n'), y, uv);
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...frames]));
}
const VIDEO = path.join(OUT, 'barcode.y4m');
makeBarcodeVideo(VIDEO, '8850999220000');

// small JPEG-like image (PNG works for the photo input)
const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMAAAAwYAQFnB4yYAAAAAElFTkSuQmCC', 'base64');

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

// ---------- harness ----------
const results = [];
let browser;
async function newPage(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
    serviceWorkers: opts.sw ? 'allow' : 'block', timezoneId: 'Asia/Bangkok', permissions: ['camera'], acceptDownloads: true });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/openfoodfacts|ERR_|Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  page.off_mode = 'serving';
  // Release 2: accounts run against a fake backend (tests/fake-backend.js); the real cloud is never called.
  if (opts.loggedOut) await ctx.addInitScript(() => { if (!localStorage.getItem('fake.users')) localStorage.setItem('fake.loggedOut', '1'); });
  await ctx.addInitScript({ path: path.join(__dirname, 'fake-backend.js') });
  await page.route('https://*.supabase.co/**', (route) => route.abort());
  await page.route('https://world.openfoodfacts.org/**', (route) => {
    const mode = page.off_mode;
    if (mode === 'down') return route.abort();
    if (mode === 'missing') return route.fulfill({ status: 404, contentType: 'application/json', body: '{"status":0}' });
    const nutr = mode === 'serving'
      ? { 'energy-kcal_serving': 150, proteins_serving: 3.2, carbohydrates_serving: 20, fat_serving: 6.5 }
      : { energy_100g: 1800, proteins_100g: 7, carbohydrates_100g: 60, fat_100g: 25 };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ status: 1, product: { product_name: 'Test Wafer', brands: 'Brand X', serving_size: '30 g', nutriments: nutr } }) });
  });
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForTimeout(300);
  return page;
}
const wait = (p, ms = 250) => p.waitForTimeout(ms);
const text = async (p, sel) => ((await p.textContent(sel)) || '').replace(/\s+/g, ' ').trim();
const tab = async (p, view) => { await p.click(`.tab[data-view=${view}]`); await wait(p, 350); };
const seedTarget = (p, kcal = 2000, from = '2026-11-01', extra = {}) => p.evaluate(([k, f, e]) => DB.setSetting('targetPeriods', [{ from: f, kcal: k, protein: 120, carbs: 250, fat: 65, ...e }]), [kcal, from, extra]);
const seedEntry = (p, date, kcal, meal = 'lunch', extra = {}) => p.evaluate(([d, k, m, e]) => DB.put('entries', { id: `e-${d}-${k}-${m}`, date: d === 'today' ? todayStr() : d, time: '12:00', meal: m, name: e.name || 'อาหารทดสอบ', portion: 1, kcal: k, protein: k / 20, carbs: k / 8, fat: k / 30, ...e }), [date, kcal, meal, extra]);
async function addFood(p, { name, kcal, protein = '', carbs = '', fat = '', portion }) {
  await tab(p, 'today');
  await p.click('#addBtn'); await wait(p);
  await p.fill('#entryForm [name=name]', name);
  await p.fill('#entryForm [name=kcal]', String(kcal));
  if (protein !== '') await p.fill('#entryForm [name=protein]', String(protein));
  if (carbs !== '') await p.fill('#entryForm [name=carbs]', String(carbs));
  if (fat !== '') await p.fill('#entryForm [name=fat]', String(fat));
  if (portion) await p.fill('#entryForm [name=portion]', String(portion));
  await p.click('#entryForm button[type=submit]'); await wait(p, 400);
}

const SCENARIOS = [];
const SCENARIOS_SW = new Set();
const SCENARIOS_OUT = new Set();
const T = (id, type, area, title, expected, fn, opts = {}) => { SCENARIOS.push({ id, type, area, title, expected, fn }); if (opts.sw) SCENARIOS_SW.add(id); if (opts.loggedOut) SCENARIOS_OUT.add(id); };

// =====================================================================
// UNIT TESTING: each screen / function on its own
// =====================================================================
T('UT-01', '+', 'S1 Today', 'Logged food updates the calorie ring and macro bars', 'Ring shows 650 / 2,000 kcal, "เหลืออีก 1,350 kcal", protein 28 / 120 g', async (p) => {
  await seedTarget(p); await p.reload(); await wait(p);
  await addFood(p, { name: 'กะเพราหมู', kcal: 650, protein: 28, carbs: 70, fat: 28 });
  const ring = await text(p, '.ring'), left = await text(p, '.left'), card = await text(p, '#targetCard');
  return [ring.includes('650') && ring.includes('2,000'), left.includes('1,350'), card.includes('28 / 120 g')].every(Boolean) && `${ring} | ${left}`;
});
T('UT-02', '+', 'S1 Today', 'Move between days and tap the date to come back', '‹ goes to เมื่อวาน, › twice to พรุ่งนี้, tapping the title returns to วันนี้', async (p) => {
  await p.click('#prevDay'); await wait(p); const a = await text(p, '#dayTitle');
  await p.click('#nextDay'); await p.click('#nextDay'); await wait(p); const b = await text(p, '#dayTitle');
  await p.click('#dayLabel'); await wait(p); const c = await text(p, '#dayTitle');
  return a === 'เมื่อวาน' && b === 'พรุ่งนี้' && c === 'วันนี้' && `${a} → ${b} → ${c}`;
});
T('UT-03', '−', 'S1 Today', 'No target set yet', 'Card shows totals and a "ตั้งเป้าหมาย" button that opens Settings', async (p) => {
  const has = await p.isVisible('#goSettings');
  await p.click('#goSettings'); await wait(p);
  return has && await p.isVisible('#view-settings') && 'set-targets card shown, button opened Settings';
});
T('UT-04', '+', 'S1 Today', 'Set and reset a one-day special target', 'Tap card → 2,400 saved with "เฉพาะวันนี้" badge; ใช้ค่าตั้งต้น returns to 2,000', async (p) => {
  await seedTarget(p); await p.reload(); await wait(p);
  await p.click('#targetTap'); await wait(p);
  await p.fill('#dayTargetForm [name=kcal]', '2400'); await p.click('#dayTargetForm button.primary'); await wait(p, 400);
  const a = await text(p, '.ring'), badge = await text(p, '.target-top');
  await p.click('#targetTap'); await wait(p); await p.click('#dayTargetReset'); await wait(p, 400);
  const b = await text(p, '.ring');
  return a.includes('2,400') && badge.includes('เฉพาะวันนี้') && b.includes('2,000') && `${a} [${badge}] → ${b}`;
});
T('UT-05', '−', 'S1 Today', 'Special target with empty calories', 'Not saved, dialog stays open', async (p) => {
  await seedTarget(p); await p.reload(); await wait(p);
  await p.click('#targetTap'); await wait(p);
  await p.fill('#dayTargetForm [name=kcal]', ''); await p.click('#dayTargetForm button.primary'); await wait(p, 200);
  const stillOpen = await p.evaluate(() => document.getElementById('dayTargetDialog').open);
  const saved = await p.evaluate(async () => (await DB.getSetting('dayTargets')) || []);
  return stillOpen && saved.length === 0 && 'empty kcal blocked, nothing saved';
});
T('UT-06', '+', 'S2 Add food', 'Add food with portion 1.5', 'Entry saved as 1.5 × values: 600 kcal, P 30; Today shows ×1.5', async (p) => {
  await addFood(p, { name: 'ข้าวมันไก่', kcal: 400, protein: 20, carbs: 50, fat: 12, portion: 1.5 });
  const e = (await p.evaluate(() => DB.all('entries')))[0];
  return e && e.kcal === 600 && e.protein === 30 && (await text(p, '#meals')).includes('×1.5') && `kcal ${e.kcal}, P ${e.protein}, portion ${e.portion}`;
});
T('UT-07', '−', 'S2 Add food', 'Save with no name', 'Form not submitted, nothing saved', async (p) => {
  await p.click('#addBtn'); await wait(p);
  await p.fill('#entryForm [name=kcal]', '300'); await p.click('#entryForm button[type=submit]'); await wait(p);
  const n = (await p.evaluate(() => DB.all('entries'))).length;
  return n === 0 && await p.evaluate(() => document.getElementById('entryDialog').open) && 'dialog stays open, 0 entries';
});
T('UT-08', '−', 'S2 Add food', 'Negative nutrient value', 'Not saved (field rejects negatives)', async (p) => {
  await p.click('#addBtn'); await wait(p);
  await p.fill('#entryForm [name=name]', 'ผิด'); await p.fill('#entryForm [name=kcal]', '-50');
  await p.click('#entryForm button[type=submit]'); await wait(p);
  return (await p.evaluate(() => DB.all('entries'))).length === 0 && '0 entries saved';
});
T('UT-09', '−', 'S2 Add food', 'Portion 0', 'Not saved', async (p) => {
  await p.click('#addBtn'); await wait(p);
  await p.fill('#entryForm [name=name]', 'ผิด'); await p.fill('#entryForm [name=kcal]', '100'); await p.fill('#entryForm [name=portion]', '0');
  await p.click('#entryForm button[type=submit]'); await wait(p);
  return (await p.evaluate(() => DB.all('entries'))).length === 0 && '0 entries saved';
});
T('UT-10', '+', 'S2 Add food', 'Edit then delete a logged food', 'Edit to 500 kcal shows on Today; delete removes it', async (p) => {
  await addFood(p, { name: 'ผัดไทย', kcal: 450 });
  await p.click('.entry'); await wait(p); await p.fill('#entryForm [name=kcal]', '500'); await p.click('#entryForm button[type=submit]'); await wait(p, 400);
  const a = await text(p, '#meals');
  await p.click('.entry'); await wait(p); await p.click('#deleteBtn'); await wait(p, 400);
  const n = (await p.evaluate(() => DB.all('entries'))).length;
  return a.includes('500') && n === 0 && `after edit: ${a.slice(0, 40)}… | after delete: ${n} entries`;
});
T('UT-11', '+', 'S2 Add food', 'Attach a meal photo', 'Photo preview shows; saved entry has a thumbnail on Today', async (p) => {
  await p.click('#addBtn'); await wait(p);
  await p.setInputFiles('#photoInput', { name: 'meal.png', mimeType: 'image/png', buffer: PHOTO }); await wait(p, 500);
  const preview = await p.isVisible('#photoPreview');
  await p.fill('#entryForm [name=name]', 'มีรูป'); await p.fill('#entryForm [name=kcal]', '100');
  await p.click('#entryForm button[type=submit]'); await wait(p, 600);
  const photos = (await p.evaluate(() => DB.all('photos'))).length;
  return preview && photos === 1 && await p.isVisible('img.thumb') && 'preview shown, 1 photo stored, thumbnail on Today';
});
T('UT-12', '+', 'S2 Add food', 'Pick from My foods suggestions', 'Typing "กะ" lists the saved food; tapping fills name and values', async (p) => {
  await addFood(p, { name: 'กะเพราไก่', kcal: 550, protein: 30 });
  await p.click('#addBtn'); await wait(p); await p.fill('#foodSearch', 'กะ'); await wait(p);
  await p.click('.suggest[data-id]'); await wait(p);
  const v = await p.evaluate(() => [document.querySelector('#entryForm [name=name]').value, document.querySelector('#entryForm [name=kcal]').value]);
  return v[0] === 'กะเพราไก่' && v[1] === '550' && v.join(' / ');
});
T('UT-13', '+', 'S3 Scan', 'Typed barcode found in Open Food Facts (per serving)', 'Form filled: Test Wafer (Brand X), 150 kcal, note "ต่อ 1 หน่วยบริโภค (30 g)"', async (p) => {
  await p.click('#addBtn'); await wait(p);
  await p.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })); });
  await p.click('#scanBtn'); await wait(p); await p.fill('#scanCode', '4006381333931'); await p.click('#scanLookup'); await wait(p, 500);
  const v = await p.evaluate(() => [document.querySelector('#entryForm [name=name]').value, document.querySelector('#entryForm [name=kcal]').value]);
  const info = await text(p, '#scanInfo');
  return v[0] === 'Test Wafer (Brand X)' && v[1] === '150' && info.includes('30 g') && `${v.join(' / ')} | ${info}`;
});
T('UT-14', '+', 'S3 Scan', 'Product with only per-100 g energy in kJ', '1800 kJ converted to 430.2 kcal, note says per 100 g', async (p) => {
  p.off_mode = '100g';
  await p.click('#addBtn'); await wait(p);
  await p.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error('x')); });
  await p.click('#scanBtn'); await wait(p); await p.fill('#scanCode', '4006381333931'); await p.click('#scanLookup'); await wait(p, 500);
  const kcal = await p.inputValue('#entryForm [name=kcal]'); const info = await text(p, '#scanInfo');
  return kcal === '430.2' && info.includes('100 g') && `${kcal} kcal | ${info}`;
});
T('UT-15', '−', 'S3 Scan', 'Barcode not in Open Food Facts', 'Message "ไม่พบบาร์โค้ด…"; after typing values and saving, the barcode is stored with the food', async (p) => {
  p.off_mode = 'missing';
  await p.click('#addBtn'); await wait(p);
  await p.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error('x')); });
  await p.click('#scanBtn'); await wait(p); await p.fill('#scanCode', '1234567890128'); await p.click('#scanLookup'); await wait(p, 500);
  const info = await text(p, '#scanInfo');
  await p.fill('#entryForm [name=name]', 'นมถั่วเหลือง'); await p.fill('#entryForm [name=kcal]', '120'); await p.click('#entryForm button[type=submit]'); await wait(p, 400);
  const f = (await p.evaluate(() => DB.all('foods')))[0];
  return info.includes('ไม่พบบาร์โค้ด') && f && f.barcode === '1234567890128' && `${info} | saved barcode ${f.barcode}`;
});
T('UT-16', '−', 'S3 Scan', 'No internet while looking up', 'Message "ค้นหาออนไลน์ไม่ได้…", form left for manual entry', async (p) => {
  p.off_mode = 'down';
  await p.click('#addBtn'); await wait(p);
  await p.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error('x')); });
  await p.click('#scanBtn'); await wait(p); await p.fill('#scanCode', '0012345678905'); await p.click('#scanLookup'); await wait(p, 500);
  const info = await text(p, '#scanInfo');
  return info.includes('ค้นหาออนไลน์ไม่ได้') && info;
});
T('UT-17', '−', 'S3 Scan', 'Barcode number too short', 'Message "เลขบาร์โค้ดสั้นเกินไป", no lookup', async (p) => {
  await p.click('#addBtn'); await wait(p);
  await p.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error('x')); });
  await p.click('#scanBtn'); await wait(p); await p.fill('#scanCode', '123'); await p.click('#scanLookup'); await wait(p, 200);
  const t = await text(p, '#toast');
  return t.includes('สั้นเกินไป') && await p.evaluate(() => document.getElementById('scanDialog').open) && t;
});
T('UT-18', '−', 'S3 Scan', 'Camera permission denied', 'Message "ไม่ได้รับอนุญาตให้ใช้กล้อง…", can still type the number', async (p) => {
  await p.click('#addBtn'); await wait(p);
  await p.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })); });
  await p.click('#scanBtn'); await wait(p, 600);
  const m = await text(p, '#scanMsg');
  return m.includes('ไม่ได้รับอนุญาต') && await p.isVisible('#scanCode') && m;
});
T('UT-19', '+', 'S3 Scan', 'Scan a real EAN-13 barcode with the camera', 'Camera reads 8850999220000, sheet closes, form filled, camera turned off', async (p) => {
  await p.click('#addBtn'); await wait(p); await p.click('#scanBtn');
  await p.waitForFunction(() => !document.getElementById('scanDialog').open, null, { timeout: 15000 });
  const info = await text(p, '#scanInfo'); const name = await p.inputValue('#entryForm [name=name]');
  const camOff = await p.evaluate(() => !document.getElementById('scanVideo').srcObject);
  return name === 'Test Wafer (Brand X)' && camOff && `${name} | ${info} | camera off`;
});
T('UT-20', '+', 'S4 Summary', 'Bar colours by target: <95% orange, 95–105% green, >105% red', '1,800 → under, 2,000 → good, 2,200 → over (target 2,000)', async (p) => {
  await seedTarget(p);
  const mon = await p.evaluate(() => mondayOf(todayStr()));
  await p.evaluate(async (m) => {
    const put = (i, k) => DB.put('entries', { id: `c${i}`, date: shiftDate(m, i), time: '12:00', meal: 'lunch', name: 'x', portion: 1, kcal: k, protein: 0, carbs: 0, fat: 0 });
    await put(0, 1800); await put(1, 2000); await put(2, 2200);
  }, mon);
  await tab(p, 'summary');
  const fills = await p.$$eval('.week-chart rect[rx]', (rs) => rs.map((r) => r.getAttribute('fill')));
  return fills.join(',') === 'var(--under),var(--good),var(--over)' && fills.join(', ');
});
T('UT-21', '+', 'S4 Summary', 'Accumulated balance and kg', 'Logged 1,500 + 1,800 vs 2,000 a day: "ขาด 700 kcal ≈ 0.09 kg", กินรวม 3,300 จากเป้ารวม 4,000', async (p) => {
  await seedTarget(p);
  const mon = await p.evaluate(() => mondayOf(todayStr()));
  await p.evaluate(async (m) => {
    const put = (i, k) => DB.put('entries', { id: `b${i}`, date: shiftDate(m, i), time: '12:00', meal: 'lunch', name: 'x', portion: 1, kcal: k, protein: 0, carbs: 0, fat: 0 });
    await put(0, 1500); await put(1, 1800);
  }, mon);
  await tab(p, 'summary');
  const t = await text(p, '#weekBalance');
  return t.includes('ขาด 700 kcal') && t.includes('≈ 0.09 kg') && t.includes('3,300') && t.includes('4,000') && t.slice(0, 90);
});
T('UT-22', '+', 'S4 Summary', 'Switch week / month and move back', 'Month view shows this month name; ‹ shows last month; tapping title returns', async (p) => {
  await tab(p, 'summary');
  await p.click('#summaryMode [data-mode=month]'); await wait(p, 400);
  const a = await text(p, '#weekTitle'), bars = await p.$$eval('.bar-hit', (r) => r.length);
  await p.click('#prevWeek'); await wait(p, 400); const b = await text(p, '#weekTitle');
  await p.click('#weekLabel'); await wait(p, 400); const c = await text(p, '#weekTitle');
  return a === 'เดือนนี้' && bars >= 28 && b === 'เดือนที่แล้ว' && c === 'เดือนนี้' && `${a} (${bars} days) → ${b} → ${c}`;
});
T('UT-23', '−', 'S4 Summary', 'Period with no data', 'Balance card says there is no logged day with a target', async (p) => {
  await tab(p, 'summary');
  const t = await text(p, '#weekBalance');
  return t.includes('ยังไม่มีวันที่บันทึก') && t;
});
T('UT-24', '+', 'S5/S6 Plan', 'Add a My foods item to a plan slot', 'Picker lists favourites first; tapping adds it to today\'s lunch with its kcal', async (p) => {
  await p.evaluate(async () => {
    await DB.put('foods', { id: 'f1', name: 'โยเกิร์ต', nameLower: 'โยเกิร์ต', kcal: 150, protein: 15, carbs: 8, fat: 5, favourite: 0, useCount: 5 });
    await DB.put('foods', { id: 'f2', name: 'สลัดอกไก่', nameLower: 'สลัดอกไก่', kcal: 380, protein: 35, carbs: 20, fat: 15, favourite: 1, useCount: 1 });
  });
  await tab(p, 'plan');
  const today = await p.evaluate(() => todayStr());
  await p.click(`.slot-add[data-date="${today}"][data-meal=lunch]`); await wait(p);
  const first = await text(p, '#pickList .suggest');
  await p.click('#pickList .suggest'); await wait(p, 400);
  const card = await text(p, '.plan-day.today');
  return first.includes('สลัดอกไก่') && card.includes('สลัดอกไก่') && card.includes('380') && card.slice(0, 80);
});
T('UT-25', '+', 'S5/S6 Plan', 'Add a new food straight into the plan', 'Add food opens in plan mode (no photo); saved to plan and My foods, not to the log', async (p) => {
  await tab(p, 'plan');
  const today = await p.evaluate(() => todayStr());
  await p.click(`.slot-add[data-date="${today}"][data-meal=dinner]`); await wait(p); await p.click('#pickNew'); await wait(p);
  const title = await text(p, '#dialogTitle'), photoHidden = await p.isHidden('#entryDialog label.photo-btn');
  await p.fill('#entryForm [name=name]', 'ต้มยำกุ้ง'); await p.fill('#entryForm [name=kcal]', '300'); await p.click('#entryForm button[type=submit]'); await wait(p, 400);
  const counts = await p.evaluate(async () => [(await DB.all('plans')).length, (await DB.all('foods')).length, (await DB.all('entries')).length]);
  return title === 'เพิ่มในแผน' && photoHidden && counts.join() === '1,1,0' && `${title}; plans/foods/entries = ${counts.join('/')}`;
});
T('UT-26', '+', 'S5 Plan', 'Copy last week into empty slots only', 'Mon breakfast copied; Thu lunch kept (not overwritten); "คัดลอก 1 รายการ"', async (p) => {
  await p.evaluate(async () => {
    const mon = mondayOf(todayStr());
    const item = (id, date, meal, name) => DB.put('plans', { id, date, meal, name, portion: 1, kcal: 100, protein: 0, carbs: 0, fat: 0, done: false, order: 1 });
    await item('a', shiftDate(mon, -7), 'breakfast', 'ข้าวต้ม'); await item('b', shiftDate(mon, -4), 'lunch', 'เก่า');
    await item('c', shiftDate(mon, 3), 'lunch', 'ใหม่');
  });
  await tab(p, 'plan'); await p.click('#copyLastWeek'); await wait(p, 500);
  const t = await text(p, '#toast');
  const names = await p.evaluate(async () => { const mon = mondayOf(todayStr()); return [(await DB.byIndex('plans', 'date', mon)).map((x) => x.name).join(), (await DB.byIndex('plans', 'date', shiftDate(mon, 3))).map((x) => x.name).join()]; });
  return t.includes('คัดลอก 1') && names[0] === 'ข้าวต้ม' && names[1] === 'ใหม่' && `${t}; Mon=${names[0]}, Thu=${names[1]}`;
});
T('UT-27', '−', 'S5 Plan', 'Copy when last week is empty', 'Message "ไม่มีอะไรให้คัดลอก…", nothing added', async (p) => {
  await tab(p, 'plan'); await p.click('#copyLastWeek'); await wait(p, 400);
  const t = await text(p, '#toast'); const n = (await p.evaluate(() => DB.all('plans'))).length;
  return t.includes('ไม่มีอะไรให้คัดลอก') && n === 0 && t;
});
T('UT-28', '+', 'S5 Plan', 'Remove a planned item', '✕ removes it from the slot and the day total', async (p) => {
  await p.evaluate(() => DB.put('plans', { id: 'r1', date: todayStr(), meal: 'snack', name: 'กล้วย', portion: 1, kcal: 100, protein: 0, carbs: 0, fat: 0, done: false, order: 1 }));
  await tab(p, 'plan'); await p.click('[data-del=r1]'); await wait(p, 400);
  const n = (await p.evaluate(() => DB.all('plans'))).length;
  return n === 0 && !(await text(p, '.plan-day.today')).includes('กล้วย') && 'removed';
});
T('UT-29', '+', 'S7 My foods', 'Search, favourite, edit and delete', 'Star moves the food to the top; edit changes kcal; delete removes it', async (p) => {
  await p.evaluate(async () => {
    await DB.put('foods', { id: 'a', name: 'ข้าวผัด', nameLower: 'ข้าวผัด', kcal: 500, protein: 0, carbs: 0, fat: 0, favourite: 0, useCount: 9 });
    await DB.put('foods', { id: 'b', name: 'ข้าวต้ม', nameLower: 'ข้าวต้ม', kcal: 250, protein: 0, carbs: 0, fat: 0, favourite: 0, useCount: 1 });
  });
  await tab(p, 'settings'); await p.click('#openFoods'); await wait(p);
  const before = await text(p, '#foodsList .open');
  await p.click('[data-star=b]'); await wait(p); const afterStar = await text(p, '#foodsList .open');
  await p.fill('#foodsSearch', 'ต้ม'); await wait(p); const search = await p.$$eval('#foodsList .open', (r) => r.length);
  await p.click('#foodsList .open'); await wait(p); await p.fill('#foodEditForm [name=kcal]', '270'); await p.click('#foodEditForm button[type=submit]'); await wait(p, 300);
  const kcal = (await p.evaluate(() => DB.get('foods', 'b'))).kcal;
  await p.click('#foodsList .open'); await wait(p); await p.click('#foodDeleteBtn'); await wait(p, 300);
  const left = (await p.evaluate(() => DB.all('foods'))).map((f) => f.id).join();
  return before.startsWith('ข้าวผัด') && afterStar.startsWith('ข้าวต้ม') && search === 1 && kcal === 270 && left === 'a' && `top before: ข้าวผัด, after ★: ข้าวต้ม, kcal→${kcal}, left: ${left}`;
});
T('UT-30', '−', 'S7 My foods', 'Rename a food to a name that already exists', 'Message "มีอาหารชื่อนี้อยู่แล้ว", name unchanged', async (p) => {
  await p.evaluate(async () => {
    await DB.put('foods', { id: 'a', name: 'ข้าวผัด', nameLower: 'ข้าวผัด', kcal: 500, favourite: 1 });
    await DB.put('foods', { id: 'b', name: 'ข้าวต้ม', nameLower: 'ข้าวต้ม', kcal: 250, favourite: 0 });
  });
  await tab(p, 'settings'); await p.click('#openFoods'); await wait(p);
  await p.click('[data-id=b]'); await wait(p); await p.fill('#foodEditForm [name=name]', 'ข้าวผัด'); await p.click('#foodEditForm button[type=submit]'); await wait(p, 200);
  const t = await text(p, '#toast'); const name = (await p.evaluate(() => DB.get('foods', 'b'))).name;
  return t.includes('มีอาหารชื่อนี้อยู่แล้ว') && name === 'ข้าวต้ม' && t;
});
T('UT-31', '+', 'S8 Settings', 'Save targets with a From date', 'A target from next Monday is listed as ล่วงหน้า, the first one as ใช้อยู่', async (p) => {
  await tab(p, 'settings');
  await p.fill('#targetsForm [name=from]', '2026-11-01'); await p.fill('#targetsForm [name=kcal]', '2000'); await p.click('#saveTargets'); await wait(p, 300);
  const next = await p.evaluate(() => shiftDate(mondayOf(todayStr()), 7));
  await p.fill('#targetsForm [name=from]', next); await p.fill('#targetsForm [name=kcal]', '2100'); await p.click('#saveTargets'); await wait(p, 300);
  const list = await text(p, '#periodsList');
  return list.includes('ล่วงหน้า') && list.includes('ใช้อยู่') && list.includes('2,100') && list;
});
T('UT-32', '−', 'S8 Settings', 'Save targets without calories, or with a negative value', 'Messages "กรุณาใส่เป้าหมายแคลอรี่" and "ค่าต้องไม่ติดลบ"; nothing saved', async (p) => {
  await tab(p, 'settings');
  await p.fill('#targetsForm [name=kcal]', ''); await p.click('#saveTargets'); await wait(p, 200); const a = await text(p, '#toast');
  await p.fill('#targetsForm [name=kcal]', '2000'); await p.fill('#targetsForm [name=protein]', '-5'); await p.click('#saveTargets'); await wait(p, 200); const b = await text(p, '#toast');
  const saved = await p.evaluate(() => DB.getSetting('targetPeriods'));
  return a.includes('กรุณาใส่เป้าหมายแคลอรี่') && b.includes('ไม่ติดลบ') && !(saved && saved.length) && `${a} | ${b}`;
});
T('UT-33', '+', 'S8 Settings', 'Delete a target period', 'Period disappears from the list', async (p) => {
  await p.evaluate(() => DB.setSetting('targetPeriods', [{ from: '2026-11-01', kcal: 2000 }, { from: '2026-12-01', kcal: 2100 }]));
  await tab(p, 'settings'); await p.click('[data-del="2026-12-01"]'); await wait(p, 300);
  const list = await text(p, '#periodsList');
  return !list.includes('2,100') && list.includes('2,000') && list;
});
T('UT-34', '+', 'S8 Settings', 'Back up all data to one file', 'File contains entries, foods, photos, plans and settings; "ล่าสุดวันนี้" shown', async (p) => {
  await seedEntry(p, 'today', 500);
  await p.evaluate(async () => { await DB.put('foods', { id: 'f', name: 'x', nameLower: 'x', kcal: 1 }); await DB.put('plans', { id: 'p', date: todayStr(), meal: 'lunch', name: 'x', kcal: 1 }); });
  await tab(p, 'settings');
  await p.evaluate(() => { navigator.canShare = undefined; });
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportBtn')]);
  const data = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  await wait(p, 300);
  const keys = ['entries', 'foods', 'photos', 'plans', 'settings'].filter((k) => Array.isArray(data[k]));
  return keys.length === 5 && data.entries.length === 1 && (await text(p, '#lastBackup')).includes('วันนี้') && `stores: ${keys.join(', ')}`;
});
T('UT-35', '−', 'S8 Settings', 'Restore a file that is not a backup', 'Message "ไฟล์นี้ไม่ใช่ไฟล์สำรองของแอป"; data unchanged', async (p) => {
  await seedEntry(p, 'today', 500);
  await tab(p, 'settings');
  await p.setInputFiles('#importInput', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') }); await wait(p, 300);
  const t = await text(p, '#toast'); const n = (await p.evaluate(() => DB.all('entries'))).length;
  return t.includes('ไม่ใช่ไฟล์สำรอง') && n === 1 && t;
});
T('UT-36', '+', 'S8 Settings', 'Clear cache and reload keeps data', 'Page reloads with ?v=…, version shown, entries still there', async (p) => {
  await seedEntry(p, 'today', 500);
  await tab(p, 'settings');
  const ver = await text(p, '#appVersion');
  await Promise.all([p.waitForNavigation(), p.click('#refreshAppBtn')]); await wait(p, 400);
  const n = (await p.evaluate(() => DB.all('entries'))).length;
  return /\?v=\d+/.test(p.url()) && n === 1 && ver.startsWith('เวอร์ชัน') && `${ver}; entries kept: ${n}`;
}, { sw: true });

// ---------- Release 2, Sprint 2: accounts (A1–A5) ----------
const fakeUsers = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('fake.users') || '[]'));
const fakeMail = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('fake.mail') || '[]'));
const addFakeUser = (p, u) => p.evaluate((x) => { const a = JSON.parse(localStorage.getItem('fake.users')); a.push(x); localStorage.setItem('fake.users', JSON.stringify(a)); }, u);
async function login(p, who, password = 'password1') {
  await p.fill('#loginForm [name=login]', who); await p.fill('#loginForm [name=password]', password);
  await p.click('#loginForm button[type=submit]'); await wait(p, 300);
}
async function register(p, { name, email, password = 'abcdefgh', password2 }) {
  await p.click('#goRegister'); await wait(p, 150);
  await p.fill('#registerForm [name=name]', name); await p.dispatchEvent('#registerForm [name=name]', 'change');
  await p.fill('#registerForm [name=email]', email); await p.dispatchEvent('#registerForm [name=email]', 'change');
  await p.fill('#registerForm [name=password]', password); await p.fill('#registerForm [name=password2]', password2 ?? password);
  await wait(p, 150);
  await p.click('#registerBtn'); await wait(p, 300);
}
const inApp = async (p) => (await p.isVisible('#view-today')) && (await p.isVisible('.tabbar'));
const onLogin = async (p) => (await p.isVisible('#loginForm')) && !(await p.isVisible('.tabbar'));
const LOGGED_OUT = { loggedOut: true };
// Release 2 Sprint 3: no internet = browser offline + the fake cloud refusing calls.
async function offline(p, on) {
  await p.evaluate((x) => (x ? localStorage.setItem('fake.offline', '1') : localStorage.removeItem('fake.offline')), on);
  await p.context().setOffline(on);
}
// A Release 1 backup file: 2 entries (one with a photo), 1 food, 1 plan item, a target.
function r1Backup() {
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  return Buffer.from(JSON.stringify({ app: 'meal-tracking', version: 2, exportedAt: '2026-12-01T10:00:00Z',
    entries: [
      { id: 'r1-a', date: today, time: '08:00', meal: 'breakfast', name: 'โจ๊กหมู', kcal: 300, protein: 15, carbs: 45, fat: 6, photoId: 'ph1' },
      { id: 'r1-b', date: today, time: '12:30', meal: 'lunch', name: 'ข้าวผัด', portion: 1, kcal: 600, protein: 20, carbs: 80, fat: 20 }],
    foods: [{ id: 'fd1', name: 'โจ๊กหมู', nameLower: 'โจ๊กหมู', kcal: 300, protein: 15, carbs: 45, fat: 6, favourite: 1, useCount: 3 }],
    photos: [{ id: 'ph1', image: 'data:image/png;base64,' + PHOTO.toString('base64'), createdAt: 1 }],
    plans: [{ id: 'pl1', date: today, meal: 'dinner', name: 'สลัด', portion: 1, kcal: 250, protein: 10, carbs: 20, fat: 12, done: false, order: 1 }],
    settings: [{ key: 'targetPeriods', value: [{ from: '2026-11-01', kcal: 1800, protein: 110, carbs: 220, fat: 60 }] }, { key: 'lastBackupAt', value: 1 }],
  }));
}
const cloudCount = (p, uid, t) => p.evaluate(([u, x]) => Object.keys(JSON.parse(localStorage.getItem(`fake.data.${u}.${x}`) || '{}')).length, [uid, t]);
// A confirmed account with nothing in it yet; logs in and lands on C3.
async function newAccount(p, name = 'Mew') {
  await addFakeUser(p, { id: 'u-new', name, email: `${name.toLowerCase()}@example.com`, password: 'abcdefgh', confirmed: true });
  await login(p, name, 'abcdefgh'); await wait(p, 200);
}

T('UT-37', '+', 'A1 Login', 'Log in with display name', 'Today opens; Settings → บัญชี shows ning and the email', async (p) => {
  const before = await onLogin(p);
  await login(p, 'Ning');
  const ok = await inApp(p);
  await tab(p, 'settings');
  const acct = await text(p, '.acct');
  return before && ok && acct.includes('ning') && acct.includes('ning@example.com') && `login screen → Today; account: ${acct}`;
}, LOGGED_OUT);
T('UT-38', '+', 'A1 Login', 'Log in with email', 'Today opens', async (p) => {
  await login(p, 'NING@example.com');
  return await inApp(p) && 'email login (any case) → Today';
}, LOGGED_OUT);
T('UT-39', '−', 'A1 Login', 'Wrong password, unknown name and empty fields', 'Same "ชื่อ/อีเมล หรือรหัสผ่านไม่ถูกต้อง" message; stays on login', async (p) => {
  await login(p, 'ning', 'wrongpass'); const a = await text(p, '#loginErr');
  await login(p, 'nobody', 'password1'); const b = await text(p, '#loginErr');
  await login(p, '', ''); const c = await text(p, '#loginErr');
  return a.includes('ไม่ถูกต้อง') && a === b && c.includes('กรุณากรอก') && await onLogin(p) && `${a} | ${c}`;
}, LOGGED_OUT);
T('UT-40', '−', 'A1 Login', 'Account whose email is not confirmed yet', 'Message asks to confirm the email; with an email login a "send again" button shows and sends', async (p) => {
  await addFakeUser(p, { id: 'u-x', name: 'ploy', email: 'ploy@example.com', password: 'abcdefgh', confirmed: false });
  await login(p, 'ploy', 'abcdefgh'); const a = await text(p, '#loginErr'); const btnByName = await p.isVisible('#resendBtn');
  await login(p, 'ploy@example.com', 'abcdefgh'); const btn = await p.isVisible('#resendBtn');
  await p.click('#resendBtn'); await wait(p, 200);
  const sent = (await fakeMail(p)).some((m) => m.to === 'ploy@example.com');
  return a.includes('ยืนยันอีเมล') && !btnByName && btn && sent && await onLogin(p) && `${a}; resend sent`;
}, LOGGED_OUT);
T('UT-41', '+', 'A2 Register', 'Register a new account', 'Name and email show ✓; A3 shows the email; account saved as not confirmed and a confirm email sent', async (p) => {
  await p.click('#goRegister'); await wait(p, 150);
  await p.fill('#registerForm [name=name]', 'พลอย'); await p.dispatchEvent('#registerForm [name=name]', 'change');
  await p.fill('#registerForm [name=email]', 'ploy@example.com'); await p.dispatchEvent('#registerForm [name=email]', 'change'); await wait(p, 200);
  const marks = `${await text(p, '#nameMsg')} ${await text(p, '#emailMsg')}`;
  await p.fill('#registerForm [name=password]', 'abcdefgh'); await p.fill('#registerForm [name=password2]', 'abcdefgh');
  await p.click('#registerBtn'); await wait(p, 300);
  const shown = await p.isVisible('#checkEmail') && (await text(p, '#sentTo')) === 'ploy@example.com';
  const u = (await fakeUsers(p)).find((x) => x.email === 'ploy@example.com');
  const sent = (await fakeMail(p)).some((m) => m.type === 'signup' && m.to === 'ploy@example.com');
  return marks.includes('ใช้ชื่อนี้ได้') && marks.includes('ใช้อีเมลนี้ได้') && shown && u && !u.confirmed && sent && `A3 shown; user พลอย saved unconfirmed; mail sent`;
}, LOGGED_OUT);
T('UT-42', '−', 'A2 Register', 'Display name already used (different case and spaces)', '"ชื่อ ... มีผู้ใช้แล้ว กรุณาเปลี่ยนชื่อ", field red, nothing saved', async (p) => {
  await register(p, { name: '  NING ', email: 'new@example.com' });
  const msg = await text(p, '#nameMsg'), red = await p.$eval('#registerForm [name=name]', (e) => e.classList.contains('err'));
  return msg.includes('มีผู้ใช้แล้ว') && red && (await fakeUsers(p)).length === 1 && await p.isVisible('#registerForm') && msg;
}, LOGGED_OUT);
T('UT-43', '−', 'A2 Register', 'Email already used', '"อีเมลนี้มีผู้ใช้แล้ว", nothing saved', async (p) => {
  await register(p, { name: 'newname', email: 'Ning@Example.com' });
  const msg = await text(p, '#emailMsg');
  return msg.includes('มีผู้ใช้แล้ว') && (await fakeUsers(p)).length === 1 && msg;
}, LOGGED_OUT);
T('UT-44', '−', 'A2 Register', 'Invalid name, bad email, short password, passwords differ, empty fields', 'Each shows its message; nothing saved', async (p) => {
  await register(p, { name: 'a', email: 'x@example.com' }); const a = await text(p, '#nameMsg');
  await p.click('#registerForm .back-login');
  await register(p, { name: 'okname', email: 'not-an-email' }); const b = await text(p, '#emailMsg');
  await p.click('#registerForm .back-login');
  await register(p, { name: 'okname', email: 'ok@example.com', password: 'short' }); const c = await text(p, '#passMsg');
  await p.click('#registerForm .back-login');
  await register(p, { name: 'okname', email: 'ok@example.com', password: 'abcdefgh', password2: 'abcdefgX' }); const d = await text(p, '#passMsg');
  await p.click('#registerForm .back-login');
  await p.click('#goRegister'); await p.click('#registerBtn'); await wait(p, 200); const e = await text(p, '#registerErr');
  const n = (await fakeUsers(p)).length;
  return a.includes('2–20') && b.includes('อีเมลไม่ถูกต้อง') && c.includes('8') && d.includes('ไม่ตรงกัน') && e.includes('ครบ') && n === 1 && [a, b, c, d, e].join(' | ');
}, LOGGED_OUT);
T('UT-45', '−', 'A2 Register', '10 accounts already exist', '"จำนวนผู้ใช้เต็มแล้ว", nothing saved', async (p) => {
  for (let i = 2; i <= 10; i++) await addFakeUser(p, { id: `u-${i}`, name: `user${i}`, email: `u${i}@example.com`, password: 'abcdefgh', confirmed: true });
  await register(p, { name: 'eleven', email: 'u11@example.com' });
  const msg = await text(p, '#registerErr');
  return msg.includes('เต็ม') && (await fakeUsers(p)).length === 10 && msg;
}, LOGGED_OUT);
T('UT-46', '+', 'A4 Forgot password', 'Ask for a reset link', '"ถ้ามีบัญชีนี้ เราได้ส่งลิงก์..." and a reset email is sent', async (p) => {
  await p.click('#goForgot'); await p.fill('#forgotForm [name=email]', 'ning@example.com');
  await p.click('#forgotForm button[type=submit]'); await wait(p, 200);
  const msg = await text(p, '#forgotMsg'), sent = (await fakeMail(p)).some((m) => m.type === 'reset' && m.to === 'ning@example.com');
  return msg.includes('ส่งลิงก์') && sent && msg;
}, LOGGED_OUT);
T('UT-47', '−', 'A4 Forgot password', 'Unknown email and badly typed email', 'Unknown email gets the same message (no hint whether it exists); bad format is refused', async (p) => {
  await p.click('#goForgot'); await p.fill('#forgotForm [name=email]', 'ning@example.com'); await p.click('#forgotForm button[type=submit]'); await wait(p, 200);
  const known = await text(p, '#forgotMsg');
  await p.fill('#forgotForm [name=email]', 'nobody@example.com'); await p.click('#forgotForm button[type=submit]'); await wait(p, 200);
  const unknown = await text(p, '#forgotMsg');
  await p.fill('#forgotForm [name=email]', 'bad'); await p.click('#forgotForm button[type=submit]'); await wait(p, 200);
  const bad = await text(p, '#forgotMsg');
  return known === unknown && bad.includes('ไม่ถูกต้อง') && `same message for both; bad: ${bad}`;
}, LOGGED_OUT);
T('UT-48', '+', 'A5 New password', 'Open the reset link and set a new password', 'A5 shows; after saving, Today opens; the new password works and the old one does not', async (p) => {
  await p.evaluate(() => localStorage.setItem('fake.recovery', JSON.stringify('u-ning')));
  await p.goto(`http://localhost:${PORT}/?r=1#type=recovery`); await wait(p, 300);
  const shown = await p.isVisible('#newPassForm');
  await p.fill('#newPassForm [name=password]', 'newpass99'); await p.fill('#newPassForm [name=password2]', 'newpass99');
  await p.click('#newPassForm button[type=submit]'); await wait(p, 300);
  const ok = await inApp(p);
  await tab(p, 'settings'); await p.click('#logoutBtn'); await wait(p, 200);
  await login(p, 'ning', 'password1'); const oldFails = await onLogin(p);
  await login(p, 'ning', 'newpass99');
  return shown && ok && oldFails && await inApp(p) && 'A5 → Today; old password refused, new one works';
}, LOGGED_OUT);
T('UT-49', '−', 'A5 New password', 'New passwords too short or different', 'Error shown, password unchanged', async (p) => {
  await p.evaluate(() => localStorage.setItem('fake.recovery', JSON.stringify('u-ning')));
  await p.goto(`http://localhost:${PORT}/?r=1#type=recovery`); await wait(p, 300);
  await p.fill('#newPassForm [name=password]', 'short'); await p.fill('#newPassForm [name=password2]', 'short');
  await p.click('#newPassForm button[type=submit]'); await wait(p, 150); const a = await text(p, '#newPassErr');
  await p.fill('#newPassForm [name=password]', 'newpass99'); await p.fill('#newPassForm [name=password2]', 'newpass98');
  await p.click('#newPassForm button[type=submit]'); await wait(p, 150); const b = await text(p, '#newPassErr');
  const pw = (await fakeUsers(p))[0].password;
  return a.includes('8') && b.includes('ไม่ตรงกัน') && pw === 'password1' && `${a} | ${b}`;
}, LOGGED_OUT);
T('UT-50', '+', 'C1 Settings', 'Log out', 'Login screen shows, tabs hidden; after reload it is still the login screen', async (p) => {
  await tab(p, 'settings'); await p.click('#logoutBtn'); await wait(p, 200);
  const a = await onLogin(p);
  await p.reload(); await wait(p, 300);
  return a && await onLogin(p) && 'logged out, stays out after reload';
});
T('UT-51', '−', 'A2 Register', 'No internet while registering', '"ไม่มีอินเทอร์เน็ต" message, nothing saved', async (p) => {
  await p.evaluate(() => localStorage.setItem('fake.offline', '1'));
  await register(p, { name: 'offline', email: 'off@example.com' });
  const msg = await text(p, '#registerErr');
  return msg.includes('อินเทอร์เน็ต') && (await fakeUsers(p)).length === 1 && msg;
}, LOGGED_OUT);

// ---------- Release 2, Sprint 3: cloud data (C1–C3) ----------
T('UT-52', '+', 'C3 First login', 'A new, empty account is offered the import once; "Start fresh" opens Today', 'Welcome shows with the person\'s name; after Start fresh and a reload it does not show again', async (p) => {
  await newAccount(p);
  const w = await p.isVisible('#welcome'); const hi = await text(p, '#welcome h1'); const tabs = await p.isVisible('.tabbar');
  await p.click('#welcomeSkip'); await wait(p, 300); const a = await inApp(p);
  await p.reload(); await wait(p, 500);
  return w && hi.includes('Mew') && !tabs && a && await inApp(p) && !(await p.isVisible('#welcome')) && `"${hi}" → Today; not shown after reload`;
}, LOGGED_OUT);
T('UT-53', '+', 'C3 First login', 'Import a Release 1 backup on first login', 'Today shows the 2 entries, the photo and the target; My foods, Plan and targets come too', async (p) => {
  await newAccount(p);
  await p.setInputFiles('#welcomeImport', { name: 'backup.json', mimeType: 'application/json', buffer: r1Backup() }); await wait(p, 1200);
  const t = await text(p, '#toast'); const a = await inApp(p);
  const meals = await text(p, '#meals'); const thumb = await p.isVisible('img.thumb'); const ring = await text(p, '.ring');
  const n = await Promise.all(['entries', 'foods', 'photos', 'plans'].map((x) => cloudCount(p, 'u-new', x)));
  const lastBackup = await p.evaluate(() => DB.getSetting('lastBackupAt'));
  return a && t.includes('นำเข้า 2') && meals.includes('โจ๊กหมู') && meals.includes('ข้าวผัด') && thumb && ring.includes('1,800')
    && n.join() === '2,1,1,1' && lastBackup == null && `${t}; cloud rows entries/foods/photos/plans = ${n.join('/')}`;
}, LOGGED_OUT);
T('UT-54', '+', 'C1 Settings', 'Importing the same backup again (merge) makes no duplicates', 'Still 2 entries, 1 food, 1 photo, 1 plan item', async (p) => {
  await newAccount(p);
  await p.setInputFiles('#welcomeImport', { name: 'backup.json', mimeType: 'application/json', buffer: r1Backup() }); await wait(p, 1200);
  await tab(p, 'settings');
  await p.setInputFiles('#importInput', { name: 'backup.json', mimeType: 'application/json', buffer: r1Backup() }); await wait(p, 300);
  await p.click('#restoreDialog button[value=merge]'); await wait(p, 1200);
  const n = await Promise.all(['entries', 'foods', 'photos', 'plans'].map((x) => cloudCount(p, 'u-new', x)));
  return n.join() === '2,1,1,1' && `after 2 imports: ${n.join('/')}`;
}, LOGGED_OUT);
T('UT-55', '−', 'C3 First login', 'Choose a file that is not a backup', '"ไม่ใช่ไฟล์สำรอง" message, still on the welcome screen, nothing saved', async (p) => {
  await newAccount(p);
  await p.setInputFiles('#welcomeImport', { name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') }); await wait(p, 400);
  const t = await text(p, '#toast');
  return t.includes('ไม่ใช่ไฟล์สำรอง') && await p.isVisible('#welcome') && (await cloudCount(p, 'u-new', 'entries')) === 0 && t;
}, LOGGED_OUT);
T('UT-56', '−', 'C3 First login', 'Import with no internet', 'Message says no internet and that importing again is safe; still on welcome; nothing saved', async (p) => {
  await newAccount(p);
  await offline(p, true);
  await p.setInputFiles('#welcomeImport', { name: 'backup.json', mimeType: 'application/json', buffer: r1Backup() }); await wait(p, 800);
  const m = await text(p, '#welcomeErr'); const bar = await p.isVisible('#offlineBar');
  await offline(p, false);
  return bar && m.includes('ไม่มีอินเทอร์เน็ต') && await p.isVisible('#welcome') && (await cloudCount(p, 'u-new', 'entries')) === 0 && m;
}, LOGGED_OUT);
T('UT-57', '+', 'C3 First login', 'An account that already has data goes straight to Today', 'No welcome screen', async (p) => {
  await p.evaluate(() => localStorage.setItem('fake.data.u-ning.entries', JSON.stringify({ x: { id: 'x', date: '2026-11-01', meal: 'lunch', name: 'x', kcal: 1 } })));
  await login(p, 'ning'); await wait(p, 300);
  return await inApp(p) && !(await p.isVisible('#welcome')) && 'Today';
}, { loggedOut: true });
T('UT-58', '−', 'C2 No internet', 'Save a food with no internet', 'Red bar shows; "บันทึกไม่สำเร็จ ไม่มีอินเทอร์เน็ต" message; sheet stays open; nothing saved; Today still shows earlier food', async (p) => {
  await addFood(p, { name: 'ก่อนเน็ตหลุด', kcal: 100 });
  await offline(p, true); await wait(p, 200);
  const bar = await text(p, '#offlineBar');
  await p.click('#addBtn'); await wait(p);
  await p.fill('#entryForm [name=name]', 'ตอนเน็ตหลุด'); await p.fill('#entryForm [name=kcal]', '200'); await p.click('#entryForm button[type=submit]'); await wait(p, 600);
  const t = await text(p, '#toast'); const open = await p.evaluate(() => document.getElementById('entryDialog').open);
  await p.click('#cancelBtn'); await wait(p);
  const meals = await text(p, '#meals'); const n = await cloudCount(p, 'u-ning', 'entries');
  await offline(p, false);
  return bar.includes('ไม่มีอินเทอร์เน็ต') && t.includes('บันทึกไม่สำเร็จ') && t.includes('อินเทอร์เน็ต') && open && meals.includes('ก่อนเน็ตหลุด') && !meals.includes('ตอนเน็ตหลุด') && n === 1
    && `bar "${bar}", toast "${t}"`;
});
T('UT-59', '+', 'C2 No internet', 'Internet comes back: the bar goes and saving works', 'Bar hidden; the food saves and shows on Today', async (p) => {
  await offline(p, true); await wait(p, 200); const a = await p.isVisible('#offlineBar');
  await offline(p, false); await wait(p, 300); const b = await p.isVisible('#offlineBar');
  await addFood(p, { name: 'เน็ตกลับมา', kcal: 120 });
  return a && !b && (await text(p, '#meals')).includes('เน็ตกลับมา') && (await cloudCount(p, 'u-ning', 'entries')) === 1 && 'bar on → off; saved';
});
T('UT-60', '+', 'C1 Settings', 'Settings no longer shows the 14-day backup warning and says data is in the cloud', 'No warning; cloud note shown', async (p) => {
  await addFood(p, { name: 'x', kcal: 1 });
  await tab(p, 'settings'); const body = await text(p, '#view-settings');
  return !body.includes('14 วัน') && !body.includes('iPhone อาจล้าง') && body.includes('คลาวด์') && 'cloud note, no warning';
});

// ---------- Release 2, Sprint 4: AI nutrition from a photo (B1–B3) ----------
const setAi = (p, mode, used) => p.evaluate(([m, u]) => { if (m) localStorage.setItem('fake.ai', m); if (u != null) localStorage.setItem('fake.aiUsed', String(u)); }, [mode, used]);
const aiCalls = async (p) => (await fakeMail(p)).filter((m) => m.type === 'ai').length;
async function photoSheet(p) {
  await p.click('#addBtn'); await wait(p);
  await p.setInputFiles('#photoInput', { name: 'meal.png', mimeType: 'image/png', buffer: PHOTO }); await wait(p, 400);
}
const vals = (p) => p.evaluate(() => ['name', 'kcal', 'protein', 'carbs', 'fat'].map((n) => document.querySelector(`#entryForm [name=${n}]`).value).join('|'));
T('UT-61', '+', 'B1/B2 Add food + AI', 'Take a photo and let AI estimate', 'Counter 0/20 → 1/20; name and values filled and tinted; note says it is an estimate; saving logs 650 kcal', async (p) => {
  await photoSheet(p);
  const before = await text(p, '#aiCount');
  await p.click('#aiBtn'); await wait(p, 400);
  const v = await vals(p); const note = await text(p, '#aiNote'); const after = await text(p, '#aiCount');
  const tinted = await p.$$eval('#entryForm .ai-filled', (x) => x.length);
  await p.click('#entryForm button[type=submit]'); await wait(p, 500);
  const meals = await text(p, '#meals');
  return before.includes('0/20') && after.includes('1/20') && v === 'ผัดกะเพราหมูสับไข่ดาว|650|28|70|28' && tinted === 5 && note.includes('ประมาณ')
    && meals.includes('ผัดกะเพรา') && meals.includes('650') && `${before} → ${after}; ${v}`;
});
T('UT-62', '−', 'B3 AI quota', '20 AI answers already used today', 'Button disabled; "ใช้ AI ครบ 20/20 ครั้งแล้ววันนี้" message; no AI call; values can still be typed', async (p) => {
  await setAi(p, 'ok', 20); await photoSheet(p);
  const dis = await p.isDisabled('#aiBtn'); const msg = await text(p, '#aiCount');
  await p.click('#aiBtn', { force: true }); await wait(p, 300);
  await p.fill('#entryForm [name=name]', 'กรอกเอง'); await p.fill('#entryForm [name=kcal]', '400'); await p.click('#entryForm button[type=submit]'); await wait(p, 500);
  return dis && msg.includes('ครบ 20/20') && (await aiCalls(p)) === 0 && (await text(p, '#meals')).includes('กรอกเอง') && msg;
});
T('UT-63', '−', 'B2 AI answer', 'Photo is not food', 'Message says no food seen and not counted; counter stays 0/20; fields stay empty', async (p) => {
  await setAi(p, 'not_food'); await photoSheet(p);
  await p.click('#aiBtn'); await wait(p, 400);
  const note = await text(p, '#aiNote'); const c = await text(p, '#aiCount');
  return note.includes('ไม่เห็นอาหาร') && note.includes('ไม่นับโควต้า') && c.includes('0/20') && (await vals(p)) === '||||' && note;
});
T('UT-64', '−', 'B2 AI answer', 'AI unsure, or AI busy', 'Each shows its own message; neither is counted', async (p) => {
  await setAi(p, 'unsure'); await photoSheet(p);
  await p.click('#aiBtn'); await wait(p, 400); const a = await text(p, '#aiNote');
  await setAi(p, 'busy'); await p.click('#aiBtn'); await wait(p, 400); const b = await text(p, '#aiNote');
  const c = await text(p, '#aiCount');
  return a.includes('ไม่แน่ใจ') && b.includes('คนใช้เยอะ') && c.includes('0/20') && `${a} / ${b}`;
});
T('UT-65', '−', 'B2 AI answer', 'No internet when pressing the AI button', '"ไม่มีอินเทอร์เน็ต ใช้ AI ไม่ได้" message; nothing filled', async (p) => {
  await photoSheet(p);
  await offline(p, true); await p.click('#aiBtn'); await wait(p, 400);
  const note = await text(p, '#aiNote'); await offline(p, false);
  return note.includes('ไม่มีอินเทอร์เน็ต') && (await vals(p)) === '||||' && note;
});
T('UT-66', '+', 'B1 Add food + AI', 'The AI button appears only with a new photo', 'No AI box without a photo or after removing the photo', async (p) => {
  await p.click('#addBtn'); await wait(p); const a = await p.isVisible('#aiBox');
  await p.setInputFiles('#photoInput', { name: 'meal.png', mimeType: 'image/png', buffer: PHOTO }); await wait(p, 400); const b = await p.isVisible('#aiBox');
  await p.click('#photoRemove'); await wait(p); const c = await p.isVisible('#aiBox');
  return !a && b && !c && 'hidden → shown with photo → hidden after ✕';
});
T('UT-67', '+', 'B2 AI answer', 'A name typed first is kept; editing a value removes the AI tint', 'Name stays "ข้าวกะเพรา"; kcal edited to 500 is no longer tinted', async (p) => {
  await photoSheet(p);
  await p.fill('#entryForm [name=name]', 'ข้าวกะเพรา');
  await p.click('#aiBtn'); await wait(p, 400);
  await p.fill('#entryForm [name=kcal]', '500');
  const name = await p.inputValue('#entryForm [name=name]');
  const kcalTint = await p.$eval('#entryForm [name=kcal]', (i) => i.classList.contains('ai-filled'));
  const protTint = await p.$eval('#entryForm [name=protein]', (i) => i.classList.contains('ai-filled'));
  return name === 'ข้าวกะเพรา' && !kcalTint && protTint && 'name kept; kcal untinted after edit';
});

// ---------- Release 2, Sprint 5: barcode not found → AI reads the label (B4) ----------
async function scanCode(p, code) {
  await p.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error('x')); });
  await p.click('#scanBtn'); await wait(p); await p.fill('#scanCode', code); await p.click('#scanLookup'); await wait(p, 500);
}
const labelPhoto = (p) => p.setInputFiles('#labelInput', { name: 'label.png', mimeType: 'image/png', buffer: PHOTO });
T('UT-68', '+', 'B4 Barcode + AI label', 'Barcode not found: AI reads the label photo', 'Label button with 0/20; values per serving filled and tinted; note shows the serving; saved food keeps the barcode', async (p) => {
  p.off_mode = 'missing';
  await p.click('#addBtn'); await wait(p); await scanCode(p, '8850039719112');
  const box = await p.isVisible('#labelBox'); const c0 = await text(p, '#labelCount');
  await labelPhoto(p); await wait(p, 500);
  const v = await vals(p); const note = await text(p, '#labelNote'); const c1 = await text(p, '#labelCount');
  await p.click('#entryForm button[type=submit]'); await wait(p, 500);
  const f = (await p.evaluate(() => DB.all('foods')))[0];
  return box && c0.includes('0/20') && c1.includes('1/20') && v === 'เวเฟอร์ช็อกโกแลต|160|2|19|8.5' && note.includes('1 ซอง (30 g)')
    && f && f.barcode === '8850039719112' && f.kcal === 160 && `${v}; ${note.split('\n')[0]}; barcode saved`;
});
T('UT-69', '−', 'B4 Barcode + AI label', 'Label photo the AI cannot read', 'Message asks for a clearer label photo; not counted; fields stay empty', async (p) => {
  p.off_mode = 'missing'; await setAi(p, 'no_label');
  await p.click('#addBtn'); await wait(p); await scanCode(p, '8850039719112');
  await labelPhoto(p); await wait(p, 500);
  const note = await text(p, '#labelNote');
  return note.includes('อ่านฉลาก') && note.includes('ไม่นับโควต้า') && (await text(p, '#labelCount')).includes('0/20') && (await vals(p)) === '||||' && note;
});
T('UT-70', '−', 'B4 Barcode + AI label', 'AI quota used up when a barcode is not found', 'Label button greyed out; "ครบ 20/20" message; choosing a file makes no AI call', async (p) => {
  p.off_mode = 'missing'; await setAi(p, 'ok', 20);
  await p.click('#addBtn'); await wait(p); await scanCode(p, '8850039719112');
  const off = await p.$eval('#labelBtn', (b) => b.classList.contains('disabled')); const msg = await text(p, '#labelCount');
  await p.evaluate(() => { document.getElementById('labelInput').disabled = false; }); await labelPhoto(p); await wait(p, 400);
  return off && msg.includes('ครบ 20/20') && (await aiCalls(p)) === 0 && msg;
});
T('UT-71', '+', 'B4 Barcode + AI label', 'The label button only appears when the label is needed', 'Hidden when Open Food Facts has the nutrition and when the lookup had no internet; shown when the product has no nutrition', async (p) => {
  await p.click('#addBtn'); await wait(p); await scanCode(p, '8850999220000'); const found = await p.isVisible('#labelBox');
  await p.click('#cancelBtn'); await wait(p);
  p.off_mode = 'down'; await p.click('#addBtn'); await wait(p); await scanCode(p, '0012345678905'); const off = await p.isVisible('#labelBox');
  await p.click('#cancelBtn'); await wait(p);
  await p.route('https://world.openfoodfacts.org/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify({ status: 1, product: { product_name: 'ขนมไม่มีข้อมูล', nutriments: {} } }) }));
  await p.click('#addBtn'); await wait(p); await scanCode(p, '8851234567892'); const noNutr = await p.isVisible('#labelBox');
  return !found && !off && noNutr && 'found: hidden · offline: hidden · no nutrition: shown';
});

// =====================================================================
// SYSTEM INTEGRATION TESTING: screens working together, data flowing between them
// =====================================================================
T('SIT-01', '+', 'S8 → S1, S4, S5', 'Default target set in Settings is used on Today, Summary and Plan', 'All three show 1,900 kcal as the target', async (p) => {
  await tab(p, 'settings');
  await p.fill('#targetsForm [name=from]', '2026-11-01'); await p.fill('#targetsForm [name=kcal]', '1900'); await p.click('#saveTargets'); await wait(p, 300);
  await tab(p, 'today'); const a = await text(p, '.ring');
  await seedEntry(p, 'today', 1000); await tab(p, 'summary'); const b = await p.getAttribute('.week-chart', 'aria-label');
  await tab(p, 'plan'); const c = await text(p, '.plan-day.today .kc');
  return a.includes('1,900') && b.includes('เป้า 1,900') && c.includes('1,900') && `Today: ${a} | Summary: …${b.slice(-22)} | Plan: ${c}`;
});
T('SIT-02', '+', 'S1 → S4, S5', 'One-day special target set on Today is used by Summary and Plan for that day only', 'Today 2,500 special; Summary bar target 2,500 today, other days 2,000; Plan header 2,500', async (p) => {
  await seedTarget(p); await seedEntry(p, 'today', 2400);
  const y = await p.evaluate(() => shiftDate(todayStr(), -1)); await seedEntry(p, y, 1500);
  await p.reload(); await wait(p);
  await p.click('#targetTap'); await wait(p); await p.fill('#dayTargetForm [name=kcal]', '2500'); await p.click('#dayTargetForm button.primary'); await wait(p, 400);
  await tab(p, 'summary'); const aria = await p.getAttribute('.week-chart', 'aria-label');
  await tab(p, 'plan'); const plan = await text(p, '.plan-day.today .kc');
  return aria.includes('2,400 kcal เป้า 2,500') && aria.includes('1,500 kcal เป้า 2,000') && plan.includes('2,500') && `${aria} | Plan: ${plan}`;
});
T('SIT-03', '+', 'S8 → S1, S4', 'Target changes mid-period; past days keep their old target', 'Days before the new From date use 2,000, days from it use 2,200; balance uses each day\'s own', async (p) => {
  const t = await p.evaluate(() => todayStr());
  const y = await p.evaluate(() => shiftDate(todayStr(), -1));
  await p.evaluate(([today]) => DB.setSetting('targetPeriods', [{ from: '2026-11-01', kcal: 2000 }, { from: today, kcal: 2200 }]), [t]);
  await seedEntry(p, y, 2000); await seedEntry(p, 'today', 2200);
  await p.reload(); await wait(p);
  const todayRing = await text(p, '.ring');
  await p.click('#prevDay'); await wait(p); const yRing = await text(p, '.ring');
  await tab(p, 'summary'); await p.click('#summaryMode [data-mode=month]'); await wait(p, 400);
  const bal = await text(p, '.balance');
  const sameMonth = y.slice(0, 7) === t.slice(0, 7);
  return todayRing.includes('2,200') && yRing.includes('2,000') && (!sameMonth || bal.includes('0 kcal')) && `today ${todayRing} | yesterday ${yRing} | month balance ${bal}`;
});
T('SIT-04', '+', 'S2 → S1, S7, S4', 'A food logged in Add food appears on Today, in My foods and in Summary', 'Today total 700; My foods has the food (used 1×); Summary bar 700 and balance −1,300', async (p) => {
  await seedTarget(p); await p.reload(); await wait(p);
  await addFood(p, { name: 'ข้าวขาหมู', kcal: 700, protein: 30 });
  const ring = await text(p, '.ring');
  await tab(p, 'settings'); const foods = await text(p, '#foodsCount');
  await p.click('#openFoods'); await wait(p); const list = await text(p, '#foodsList'); await p.click('#foodsClose');
  await tab(p, 'summary'); const aria = await p.getAttribute('.week-chart', 'aria-label'); const bal = await text(p, '.balance');
  return ring.includes('700') && list.includes('ข้าวขาหมู') && aria.includes('700 kcal') && bal.includes('ขาด 1,300') && `Today ${ring} | My foods ${foods} | Summary ${bal}`;
});
T('SIT-05', '+', 'S2 → S1, S4', 'Editing and deleting a log entry updates Today and Summary', 'After edit 900 → Summary 900; after delete Summary shows no data', async (p) => {
  await seedTarget(p); await p.reload(); await wait(p);
  await addFood(p, { name: 'พิซซ่า', kcal: 800 });
  await p.click('.entry'); await wait(p); await p.fill('#entryForm [name=kcal]', '900'); await p.click('#entryForm button[type=submit]'); await wait(p, 400);
  await tab(p, 'summary'); const a = await p.getAttribute('.week-chart', 'aria-label');
  await tab(p, 'today'); await p.click('.entry'); await wait(p); await p.click('#deleteBtn'); await wait(p, 400);
  await tab(p, 'summary'); const b = await text(p, '#weekBalance');
  return a.includes('900 kcal') && b.includes('ยังไม่มีวันที่บันทึก') && `after edit: ${a} | after delete: ${b}`;
});
T('SIT-06', '+', 'S3 → S2 → S7 → S3', 'Scanned product is remembered; rescanning offline fills from My foods', 'First scan saves barcode to My foods; second scan with internet down fills "จากอาหารของฉัน" with no network call', async (p) => {
  await p.click('#addBtn'); await wait(p); await p.click('#scanBtn');
  await p.waitForFunction(() => !document.getElementById('scanDialog').open, null, { timeout: 15000 });
  await p.click('#entryForm button[type=submit]'); await wait(p, 400);
  p.off_mode = 'down';
  let calls = 0; p.on('request', (r) => { if (r.url().includes('openfoodfacts')) calls++; });
  await p.click('#addBtn'); await wait(p); await p.click('#scanBtn');
  await p.waitForFunction(() => !document.getElementById('scanDialog').open, null, { timeout: 15000 });
  const info = await text(p, '#scanInfo'); const kcal = await p.inputValue('#entryForm [name=kcal]');
  const f = (await p.evaluate(() => DB.all('foods')))[0];
  return f.barcode === '8850999220000' && info.includes('จากอาหารของฉัน') && kcal === '150' && calls === 0 && `${info}; network calls: ${calls}`;
});
T('SIT-07', '+', 'S5 → S1 → S4', 'Planned food → "กินแล้ว" on Today → logged, ticked in Plan, counted in Summary', 'Before: totals 0, row greyed; after: ring 380, plan shows ✓, Summary bar 380', async (p) => {
  await seedTarget(p);
  await p.evaluate(() => DB.put('plans', { id: 'pl', date: todayStr(), meal: 'lunch', name: 'สลัดอกไก่', portion: 1, kcal: 380, protein: 35, carbs: 20, fat: 15, done: false, order: 1 }));
  await p.reload(); await wait(p);
  const before = await text(p, '.ring'); const planned = await p.isVisible('.entry.planned');
  await p.click('.ate-btn'); await wait(p, 400);
  const after = await text(p, '.ring');
  await tab(p, 'plan'); const plan = await text(p, '.plan-day.today');
  await tab(p, 'summary'); const aria = await p.getAttribute('.week-chart', 'aria-label');
  const e = (await p.evaluate(() => DB.all('entries')))[0];
  return before.startsWith('0') && planned && after.startsWith('380') && plan.includes('✓ สลัดอกไก่') && aria.includes('380 kcal') && e.planId === 'pl' && `ring ${before} → ${after} | plan: ✓ | summary: ${aria.slice(0, 30)}`;
});
T('SIT-08', '+', 'S2 → S5, S1', 'Deleting the entry made by "กินแล้ว" puts the plan item back', 'Plan item not done again; Today shows it as planned', async (p) => {
  await p.evaluate(() => DB.put('plans', { id: 'pl', date: todayStr(), meal: 'lunch', name: 'สลัด', portion: 1, kcal: 380, protein: 0, carbs: 0, fat: 0, done: false, order: 1 }));
  await p.reload(); await wait(p);
  await p.click('.ate-btn'); await wait(p, 400);
  await p.click('.entry:not(.planned)'); await wait(p); await p.click('#deleteBtn'); await wait(p, 400);
  const plan = await p.evaluate(() => DB.get('plans', 'pl'));
  return plan.done === false && await p.isVisible('.ate-btn') && 'plan item restored';
});
T('SIT-09', '+', 'S5 → S7, S6, S2', 'A new food added from the Plan is available everywhere', 'Shows in My foods, the plan picker and Add food suggestions', async (p) => {
  await tab(p, 'plan');
  const today = await p.evaluate(() => todayStr());
  await p.click(`.slot-add[data-date="${today}"][data-meal=lunch]`); await wait(p); await p.click('#pickNew'); await wait(p);
  await p.fill('#entryForm [name=name]', 'แกงเขียวหวาน'); await p.fill('#entryForm [name=kcal]', '450'); await p.click('#entryForm button[type=submit]'); await wait(p, 400);
  await p.click(`.slot-add[data-date="${today}"][data-meal=dinner]`); await wait(p); const picker = await text(p, '#pickList'); await p.click('#pickCancel');
  await tab(p, 'today'); await p.click('#addBtn'); await wait(p); await p.fill('#foodSearch', 'แกง'); await wait(p); const sugg = await text(p, '#suggestions'); await p.click('#cancelBtn');
  await tab(p, 'settings'); await p.click('#openFoods'); await wait(p); const mine = await text(p, '#foodsList');
  return [picker, sugg, mine].every((s) => s.includes('แกงเขียวหวาน')) && 'found in picker, suggestions and My foods';
});
T('SIT-10', '+', 'S7 → S2, S6; S1 history', 'Editing a My foods item changes future picks only', 'Suggestion fills new 600 kcal; the food logged earlier stays 500 on Today', async (p) => {
  await addFood(p, { name: 'ข้าวมันไก่', kcal: 500 });
  await tab(p, 'settings'); await p.click('#openFoods'); await wait(p);
  await p.click('#foodsList .open'); await wait(p); await p.fill('#foodEditForm [name=kcal]', '600'); await p.click('#foodEditForm button[type=submit]'); await wait(p, 300); await p.click('#foodsClose');
  await tab(p, 'today'); const meals = await text(p, '#meals');
  await p.click('#addBtn'); await wait(p); await p.click('.suggest[data-id]'); await wait(p);
  const kcal = await p.inputValue('#entryForm [name=kcal]');
  return kcal === '600' && meals.includes('500') && `new pick ${kcal} kcal; logged entry still 500`;
});
T('SIT-11', '+', 'S8 ↔ all', 'Back up, wipe, restore (replace): every screen shows the same data again', 'Entries, photo, My foods, plan, targets and special target all come back', async (p) => {
  await seedTarget(p);
  await p.evaluate(async () => {
    await DB.setSetting('dayTargets', [{ date: todayStr(), kcal: 2300, protein: 0, carbs: 0, fat: 0 }]);
    await DB.put('foods', { id: 'f', name: 'ส้มตำ', nameLower: 'ส้มตำ', kcal: 200 });
    await DB.put('plans', { id: 'p', date: todayStr(), meal: 'dinner', name: 'ส้มตำ', kcal: 200, portion: 1, done: false, order: 1 });
  });
  await p.reload(); await wait(p);
  await p.click('#addBtn'); await wait(p);
  await p.setInputFiles('#photoInput', { name: 'meal.png', mimeType: 'image/png', buffer: PHOTO }); await wait(p, 400);
  await p.fill('#entryForm [name=name]', 'ไก่ย่าง'); await p.fill('#entryForm [name=kcal]', '350'); await p.click('#entryForm button[type=submit]'); await wait(p, 500);
  await tab(p, 'settings'); await p.evaluate(() => { navigator.canShare = undefined; });
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportBtn')]);
  const file = await dl.path(); const buf = fs.readFileSync(file);
  await p.evaluate(async () => { for (const s of DB.STORES) await DB.clear(s); });
  await p.reload(); await wait(p);
  if (await p.isVisible('#welcome')) { await p.click('#welcomeSkip'); await wait(p, 300); } // an emptied account is offered the import (C3)
  const wiped = await text(p, '#meals');
  await tab(p, 'settings');
  await p.setInputFiles('#importInput', { name: 'backup.json', mimeType: 'application/json', buffer: buf }); await wait(p, 300);
  await p.click('#restoreDialog button[value=replace]'); await wait(p, 800);
  await tab(p, 'today'); const meals = await text(p, '#meals'); const ring = await text(p, '.ring'); const thumb = await p.isVisible('img.thumb');
  await tab(p, 'plan'); const plan = await text(p, '.plan-day.today');
  const foods = (await p.evaluate(() => DB.all('foods'))).map((f) => f.name).sort().join();
  return wiped.includes('ยังไม่มีรายการ') && meals.includes('ไก่ย่าง') && meals.includes('ส้มตำ') && ring.includes('2,300') && thumb && plan.includes('ส้มตำ') && foods.includes('ไก่ย่าง') && foods.includes('ส้มตำ') && `restored: ${ring}; photo ${thumb}; foods ${foods}`;
});
T('SIT-12', '−', 'S8 ↔ all', 'Restoring the same backup with "merge" does not duplicate data', 'Entry, food and plan counts stay the same after a merge', async (p) => {
  await seedEntry(p, 'today', 500);
  await p.evaluate(async () => { await DB.put('foods', { id: 'f', name: 'x', nameLower: 'x', kcal: 1 }); await DB.put('plans', { id: 'p', date: todayStr(), meal: 'lunch', name: 'x', kcal: 1, portion: 1, done: false }); });
  await tab(p, 'settings'); await p.evaluate(() => { navigator.canShare = undefined; });
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportBtn')]);
  const buf = fs.readFileSync(await dl.path());
  await p.setInputFiles('#importInput', { name: 'b.json', mimeType: 'application/json', buffer: buf }); await wait(p, 300);
  await p.click('#restoreDialog button[value=merge]'); await wait(p, 600);
  const counts = await p.evaluate(async () => [(await DB.all('entries')).length, (await DB.all('foods')).length, (await DB.all('plans')).length]);
  return counts.join() === '1,1,1' && `entries/foods/plans = ${counts.join('/')}`;
});
T('SIT-13', '+', 'S4 → S1', 'Tapping a day on the Summary chart opens it on Today', 'Tap Monday bar → Today shows Monday with its entry', async (p) => {
  const mon = await p.evaluate(() => mondayOf(todayStr()));
  await seedEntry(p, mon, 1234);
  await tab(p, 'summary'); await p.click('.bar-hit >> nth=0'); await wait(p, 400);
  const sub = await text(p, '#daySub'); const meals = await text(p, '#meals');
  return await p.isVisible('#view-today') && meals.includes('1,234') && `${sub}: ${meals.slice(0, 40)}`;
});
T('SIT-14', '−', 'S8 → S1, S4', 'Days before the first target\'s From date have no target and are left out of the balance', '29 Nov shows "ยังไม่มีเป้าหมายในวันนี้"; balance counts only days from 30 Nov', async (p) => {
  await p.evaluate(() => DB.setSetting('targetPeriods', [{ from: '2026-11-30', kcal: 2000 }]));
  await seedEntry(p, '2026-11-29', 3000); await seedEntry(p, '2026-11-30', 1800);
  await p.evaluate(() => { currentDate = '2026-11-29'; }); await tab(p, 'today');
  const card = await text(p, '#targetCard');
  await p.evaluate(() => { summaryStart = '2026-11-01'; summaryMode = 'month'; }); await tab(p, 'summary');
  const bal = await text(p, '#weekBalance');
  return card.includes('ยังไม่มีเป้าหมายในวันนี้') && bal.includes('ขาด 200') && bal.includes('ใน 1 วัน') && `29 Nov: no target | Nov balance: ${bal.slice(0, 60)}`;
});
T('SIT-15', '−', 'S7 → S1, S5', 'Deleting a My foods item keeps past log entries and plans', 'Entry and plan item using that food are still shown', async (p) => {
  await addFood(p, { name: 'ข้าวเหนียวมะม่วง', kcal: 450 });
  const fid = (await p.evaluate(() => DB.all('foods')))[0].id;
  await p.evaluate((id) => DB.put('plans', { id: 'p', date: todayStr(), meal: 'snack', name: 'ข้าวเหนียวมะม่วง', foodId: id, kcal: 450, portion: 1, done: false, order: 1 }), fid);
  await tab(p, 'settings'); await p.click('#openFoods'); await wait(p); await p.click('#foodsList .open'); await wait(p); await p.click('#foodDeleteBtn'); await wait(p, 300); await p.click('#foodsClose');
  await tab(p, 'today'); const meals = await text(p, '#meals');
  await tab(p, 'plan'); const plan = await text(p, '.plan-day.today');
  const counts = await p.evaluate(async () => [(await DB.all('foods')).length, (await DB.all('entries')).length]);
  return counts.join() === '0,1' && meals.includes('ข้าวเหนียวมะม่วง') && plan.includes('ข้าวเหนียวมะม่วง') && 'food removed; entry and plan kept';
});
T('SIT-16', '−', 'S8 ↔ all', 'A bad restore file leaves every screen unchanged', 'After the error, Today, Plan and My foods show the same data as before', async (p) => {
  await seedTarget(p); await seedEntry(p, 'today', 600, 'lunch', { name: 'ผัดซีอิ๊ว' });
  await p.evaluate(async () => { await DB.put('foods', { id: 'f', name: 'ผัดซีอิ๊ว', nameLower: 'ผัดซีอิ๊ว', kcal: 600 }); await DB.put('plans', { id: 'p', date: todayStr(), meal: 'dinner', name: 'ต้มจืด', kcal: 150, portion: 1, done: false }); });
  await tab(p, 'settings');
  await p.setInputFiles('#importInput', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('not json') }); await wait(p, 300);
  const t = await text(p, '#toast');
  await tab(p, 'today'); const meals = await text(p, '#meals'); const ring = await text(p, '.ring');
  const counts = await p.evaluate(async () => [(await DB.all('entries')).length, (await DB.all('foods')).length, (await DB.all('plans')).length]);
  return t.includes('ไม่ใช่ไฟล์สำรอง') && meals.includes('ผัดซีอิ๊ว') && meals.includes('ต้มจืด') && ring.includes('600') && counts.join() === '1,1,1' && `${t}; data unchanged`;
});
T('SIT-17', '−', 'C2 + service worker', 'Opening the app with no internet, then the internet comes back', 'App opens with the red no-internet bar and a load message; when back online the bar goes and the saved food appears', async (p) => {
  await seedTarget(p); await addFood(p, { name: 'ข้าวมันไก่', kcal: 550 });
  await p.waitForFunction(async () => !!(await navigator.serviceWorker.ready).active, null, { timeout: 10000 });
  await p.reload(); await wait(p, 600);
  await offline(p, true);
  await p.reload(); await wait(p, 800);
  const bar = await p.isVisible('#offlineBar'); const msg = await text(p, '#toast'); const title = await text(p, '#dayTitle');
  await offline(p, false); await wait(p, 800);
  const meals = await text(p, '#meals');
  return bar && msg.includes('อินเทอร์เน็ต') && title === 'วันนี้' && !(await p.isVisible('#offlineBar')) && meals.includes('ข้าวมันไก่')
    && `offline: bar + "${msg}"; online: ข้าวมันไก่ shown`;
}, { sw: true });
T('SIT-18', '+', 'Accounts end to end', 'Register → confirm email → log in by name → use app → log out → log in by email', 'Each step lands on the right screen; the food logged is still there after logging back in', async (p) => {
  await register(p, { name: 'Ploy', email: 'ploy@example.com' });
  const a = await p.isVisible('#checkEmail');
  await p.click('#checkEmail .back-login'); await login(p, 'ploy', 'abcdefgh'); const b = await text(p, '#loginErr');
  await p.evaluate(() => FakeBackend._confirm('ploy@example.com'));
  await login(p, 'ploy', 'abcdefgh'); const w = await p.isVisible('#welcome');
  await p.click('#welcomeSkip'); await wait(p, 300); const c = w && await inApp(p);
  await addFood(p, { name: 'ส้มตำ', kcal: 200 });
  await tab(p, 'settings'); const acct = await text(p, '.acct'); await p.click('#logoutBtn'); await wait(p, 200);
  await login(p, 'ploy@example.com', 'abcdefgh'); await tab(p, 'today');
  const meals = await text(p, '#meals');
  return a && b.includes('ยืนยันอีเมล') && c && acct.includes('Ploy') && meals.includes('ส้มตำ') && 'A2 → A3 → blocked until confirmed → Today → logout → back in by email';
}, { loggedOut: true });
T('SIT-19', '+', 'Accounts end to end', 'Login is remembered', 'After a reload the app opens straight on Today, no login screen', async (p) => {
  await login(p, 'ning'); const a = await inApp(p);
  await p.reload(); await wait(p, 300);
  return a && await inApp(p) && !(await p.isVisible('#loginForm')) && 'reload → Today';
}, { loggedOut: true });

T('SIT-20', '+', 'Accounts + cloud data', 'Each person sees only their own data', 'Ploy does not see ning\'s food; after switching back ning sees it again', async (p) => {
  await login(p, 'ning'); await addFood(p, { name: 'ของนิ้ง', kcal: 400 });
  await addFakeUser(p, { id: 'u-ploy', name: 'Ploy', email: 'ploy@example.com', password: 'abcdefgh', confirmed: true });
  await tab(p, 'settings'); await p.click('#logoutBtn'); await wait(p, 200);
  await login(p, 'Ploy', 'abcdefgh'); await p.click('#welcomeSkip'); await wait(p, 300);
  const ploy = await text(p, '#meals');
  await addFood(p, { name: 'ของพลอย', kcal: 200 });
  await tab(p, 'settings'); await p.click('#logoutBtn'); await wait(p, 200);
  await login(p, 'ning'); await wait(p, 300); const ning = await text(p, '#meals');
  return !ploy.includes('ของนิ้ง') && ning.includes('ของนิ้ง') && !ning.includes('ของพลอย') && 'ning ↔ Ploy kept apart';
}, { loggedOut: true });
T('SIT-21', '+', 'Cloud data + photos', 'A food with a photo is still there after a reload (comes back from the cloud)', 'Entry and photo thumbnail show after reload; photo file is in the cloud', async (p) => {
  await p.click('#addBtn'); await wait(p);
  await p.setInputFiles('#photoInput', { name: 'meal.png', mimeType: 'image/png', buffer: PHOTO }); await wait(p, 400);
  await p.fill('#entryForm [name=name]', 'มีรูป'); await p.fill('#entryForm [name=kcal]', '300'); await p.click('#entryForm button[type=submit]'); await wait(p, 600);
  await p.reload(); await wait(p, 600);
  const meals = await text(p, '#meals'); const thumb = await p.isVisible('img.thumb');
  return meals.includes('มีรูป') && thumb && (await cloudCount(p, 'u-ning', 'photos')) === 1 && 'entry + photo back after reload';
});

T('SIT-22', '+', 'AI + Today + My foods + Summary + Settings', 'An AI-estimated meal flows to every screen', 'Today, My foods and Summary show 650 kcal; Settings shows AI today 1/20; reopening the sheet starts clean', async (p) => {
  await photoSheet(p); await p.click('#aiBtn'); await wait(p, 400);
  await p.click('#entryForm button[type=submit]'); await wait(p, 500);
  const meals = await text(p, '#meals');
  await p.click('#addBtn'); await wait(p); const clean = !(await p.isVisible('#aiNote')) && (await p.$$eval('#entryForm .ai-filled', (x) => x.length)) === 0;
  await p.click('#cancelBtn'); await wait(p);
  await tab(p, 'summary'); const aria = await p.getAttribute('.week-chart', 'aria-label');
  await tab(p, 'settings'); await wait(p, 300); const ai = await text(p, '#aiToday');
  const foods = await p.evaluate(async () => (await DB.all('foods')).map((f) => `${f.name}:${f.kcal}`).join());
  return meals.includes('650') && aria.includes('650 kcal') && ai.includes('1/20') && foods.includes('ผัดกะเพราหมูสับไข่ดาว:650') && clean && `AI today ${ai}; ${foods}`;
});

T('SIT-23', '+', 'Scan + AI label + My foods + Today', 'A label read by AI is remembered: the next scan of that barcode needs no AI', 'Second scan fills from My foods; only 1 AI call in total; both entries on Today', async (p) => {
  p.off_mode = 'missing';
  await p.click('#addBtn'); await wait(p); await scanCode(p, '8850039719112');
  await labelPhoto(p); await wait(p, 500); await p.click('#entryForm button[type=submit]'); await wait(p, 500);
  await p.click('#addBtn'); await wait(p); await scanCode(p, '8850039719112');
  const info = await text(p, '#scanInfo'); const box = await p.isVisible('#labelBox'); const kcal = await p.inputValue('#entryForm [name=kcal]');
  await p.click('#entryForm button[type=submit]'); await wait(p, 500);
  const n = (await text(p, '#meals')).split('เวเฟอร์ช็อกโกแลต').length - 1;
  return info.includes('อาหารของฉัน') && !box && kcal === '160' && (await aiCalls(p)) === 1 && n === 2 && `2nd scan: ${info}; AI calls 1; 2 entries`;
});

// ---------- run ----------
(async () => {
  const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
  await new Promise((r) => server.listen(PORT, r));
  browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${VIDEO}`] });
  for (const s of SCENARIOS) {
    if (only && !only.test(s.id)) continue;
    const sw = SCENARIOS_SW.has(s.id);
    let status = 'FAIL', actual = '';
    let page;
    try {
      page = await newPage({ sw, loggedOut: SCENARIOS_OUT.has(s.id) });
      const r = await s.fn(page);
      if (page.errors.length) actual = `console errors: ${page.errors.join(' | ')}`;
      else if (r) { status = 'PASS'; actual = typeof r === 'string' ? r : 'ok'; }
      else actual = 'expected result not met';
      if (status === 'FAIL') await page.screenshot({ path: path.join(OUT, `${s.id}.png`) }).catch(() => {});
    } catch (err) {
      actual = `error: ${err.message.split('\n')[0]}`;
      if (page) await page.screenshot({ path: path.join(OUT, `${s.id}.png`) }).catch(() => {});
    }
    if (page) await page.context().close();
    results.push({ id: s.id, type: s.type === '+' ? 'Positive' : 'Negative', area: s.area, title: s.title, expected: s.expected, status, actual });
    console.log(`${status === 'PASS' ? '✓' : '✗'} ${s.id} ${s.title}${status === 'PASS' ? '' : `\n    ${actual}`}`);
  }
  await browser.close(); server.close();
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ ranAt: new Date().toISOString(), browser: `Chromium ${browser.version()}`, results }, null, 2));
  const pass = results.filter((r) => r.status === 'PASS').length;
  console.log(`\n${pass}/${results.length} passed. Results: ${path.join(OUT, 'results.json')}`);
  process.exit(pass === results.length ? 0 : 1);
})();
