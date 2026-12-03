const MEALS = [
  { key: 'breakfast', label: 'มื้อเช้า' },
  { key: 'lunch', label: 'มื้อกลางวัน' },
  { key: 'dinner', label: 'มื้อเย็น' },
  { key: 'snack', label: 'ของว่าง' },
];
const MACROS = [
  { key: 'protein', label: 'โปรตีน', color: 'var(--protein)' },
  { key: 'carbs', label: 'คาร์บ', color: 'var(--carbs)' },
  { key: 'fat', label: 'ไขมัน', color: 'var(--fat)' },
];

const $ = (id) => document.getElementById(id);
const dialog = $('entryDialog');
const form = $('entryForm');
let currentDate = todayStr();
let editingId = null;

// ---------- helpers ----------
function todayStr(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function toDate(dateStr) { const [y, m, d] = dateStr.split('-').map(Number); return new Date(y, m - 1, d); }
function shiftDate(dateStr, days) { const d = toDate(dateStr); d.setDate(d.getDate() + days); return todayStr(d); }
function dayTitle(dateStr) {
  const today = todayStr();
  if (dateStr === today) return 'วันนี้';
  if (dateStr === shiftDate(today, -1)) return 'เมื่อวาน';
  if (dateStr === shiftDate(today, 1)) return 'พรุ่งนี้';
  return toDate(dateStr).toLocaleDateString('th-TH', { weekday: 'long' });
}
const thaiDate = (dateStr) => toDate(dateStr).toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
function guessMeal(time) {
  const h = Number(time.split(':')[0]);
  if (h < 10) return 'breakfast';
  if (h < 15) return 'lunch';
  if (h < 21) return 'dinner';
  return 'snack';
}
const num = (v) => (v === '' || v == null || isNaN(Number(v)) ? 0 : Number(v));
const fmt = (n) => (Math.round(n * 10) / 10).toLocaleString('en-US');
const fmt0 = (n) => Math.round(n).toLocaleString('en-US');
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// Status vs target: under 90% good, 90–105% warn, over 105% over.
function status(eaten, target) {
  if (!target) return 'good';
  const r = eaten / target;
  return r > 1.05 ? 'over' : r >= 0.9 ? 'warn' : 'good';
}
function toast(msg, ms = 2500) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => (t.hidden = true), ms);
}
// ---------- C2 Cloud saving and no internet (Release 2) ----------
const saveErrMsg = (err) => (err && err.code === 'offline') || !navigator.onLine
  ? 'บันทึกไม่สำเร็จ ไม่มีอินเทอร์เน็ต ลองใหม่อีกครั้ง' : 'บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง';
DB.onSaving = (on) => { $('savingNote').hidden = !on; };
DB.onSaveFailed = (err) => { err.shown = true; toast(saveErrMsg(err), 4000); };
window.addEventListener('unhandledrejection', (ev) => {
  const err = ev.reason;
  if (!err || !err.code) return;
  ev.preventDefault(); // expected cloud problem: the person gets a message instead of a console error
  if (err.shown) return;
  err.shown = true;
  toast(err.code === 'offline' ? 'โหลดข้อมูลไม่สำเร็จ ไม่มีอินเทอร์เน็ต' : 'โหลดข้อมูลไม่สำเร็จ ลองใหม่อีกครั้ง', 4000);
});
function paintOnline() { $('offlineBar').hidden = navigator.onLine; }
window.addEventListener('offline', paintOnline);
window.addEventListener('online', () => {
  paintOnline();
  const on = document.querySelector('.tab.on');
  if (on && !document.body.classList.contains('signed-out')) showView(on.dataset.view); // load what failed before
});
paintOnline();
// ---------- Targets ----------
// Default targets are periods with a start date ("from"); a day uses the latest
// period that started on or before it. A one-day special target overrides that.
const EARLIEST = '2000-01-01';
const TARGET_KEYS = ['kcal', 'protein', 'carbs', 'fat'];
async function getPeriods() {
  let periods = await DB.getSetting('targetPeriods');
  if (!periods) {
    const old = await DB.getSetting('targets'); // sprint 1 single target
    periods = old && num(old.kcal) > 0 ? [{ from: EARLIEST, ...old }] : [];
    if (periods.length) await DB.setSetting('targetPeriods', periods);
  }
  return periods.sort((a, b) => a.from.localeCompare(b.from));
}
const getDayTargets = async () => (await DB.getSetting('dayTargets')) || [];
function periodFor(periods, date) {
  let found = null;
  for (const p of periods) if (p.from <= date) found = p;
  return found;
}
// -> { kcal, protein, carbs, fat, special: bool, base: default or null } or null
async function targetFor(date) {
  const [periods, days] = await Promise.all([getPeriods(), getDayTargets()]);
  const base = periodFor(periods, date);
  const special = days.find((d) => d.date === date);
  if (special) return { ...special, special: true, base };
  return base ? { ...base, special: false, base } : null;
}
function mondayOf(dateStr) {
  const d = toDate(dateStr);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return todayStr(d);
}
const fromLabel = (from) => (from === EARLIEST ? 'ตั้งแต่เริ่มใช้แอป' : `ตั้งแต่ ${thaiDate(from)}`);
const targetText = (t) => `${fmt0(num(t.kcal))} kcal · P ${fmt(num(t.protein))} · C ${fmt(num(t.carbs))} · F ${fmt(num(t.fat))}`;

// ---------- tabs ----------
function showView(name) {
  for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== `view-${name}`;
  for (const t of document.querySelectorAll('.tab')) t.classList.toggle('on', t.dataset.view === name);
  if (name === 'today') renderToday();
  if (name === 'summary') renderSummary();
  if (name === 'plan') renderPlan();
  if (name === 'settings') renderSettings();
  window.scrollTo(0, 0);
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showView(t.dataset.view)));

// ---------- S1 Today ----------
let renderToken = 0;
async function renderToday() {
  const token = ++renderToken;
  $('dayTitle').textContent = dayTitle(currentDate);
  $('daySub').textContent = thaiDate(currentDate);
  const [loaded, targets, dayPlans] = await Promise.all([DB.byIndex('entries', 'date', currentDate), targetFor(currentDate), DB.byIndex('plans', 'date', currentDate)]);
  if (token !== renderToken) return; // a newer render started (fast day switching)
  const planned = dayPlans.filter((x) => !x.done).sort((a, b) => (a.order || 0) - (b.order || 0));
  const entries = loaded.sort((a, b) => a.time.localeCompare(b.time));
  const tot = entries.reduce((t, e) => ({
    kcal: t.kcal + num(e.kcal), protein: t.protein + num(e.protein), carbs: t.carbs + num(e.carbs), fat: t.fat + num(e.fat),
  }), { kcal: 0, protein: 0, carbs: 0, fat: 0 });

  const first = targets ? null : (await getPeriods())[0];
  if (token !== renderToken) return;
  $('targetCard').innerHTML = targets ? targetCard(tot, targets) : setTargetsCard(tot, first);

  const container = $('meals');
  if (!entries.length && !planned.length) {
    container.innerHTML = '<p class="empty">ยังไม่มีรายการ<br>แตะ + เพื่อบันทึกสิ่งที่กิน</p>';
    return;
  }
  container.innerHTML = MEALS.map(({ key, label }) => {
    const items = entries.filter((e) => e.meal === key);
    const plans = planned.filter((x) => x.meal === key);
    if (!items.length && !plans.length) return '';
    const kcal = items.reduce((s, e) => s + num(e.kcal), 0);
    return `<section class="meal-group"><h3>${label}<small>${fmt0(kcal)} kcal</small></h3>
      ${items.map((e) => `<button class="entry" data-id="${e.id}">
        ${e.photoId ? `<img class="thumb" data-photo="${e.photoId}" alt="">` : ''}
        <div class="name"><div>${escapeHtml(e.name)}</div>
          <div class="macros">${e.time}${num(e.portion) && num(e.portion) !== 1 ? ` · ×${fmt(num(e.portion))}` : ''} · P ${fmt(num(e.protein))} · C ${fmt(num(e.carbs))} · F ${fmt(num(e.fat))}</div></div>
        <div class="kcal">${fmt0(num(e.kcal))}</div></button>`).join('')}
      ${plans.map((x) => `<div class="entry planned"><div class="name"><div>${escapeHtml(x.name)}</div>
          <div class="macros">ในแผน · ${fmt0(num(x.kcal))} kcal</div></div>
        <button type="button" class="ate-btn" data-plan="${x.id}">กินแล้ว</button></div>`).join('')}
    </section>`;
  }).join('');
  for (const img of container.querySelectorAll('img[data-photo]')) {
    photoUrl(img.dataset.photo).then((url) => { if (url) img.src = url; else img.remove(); });
  }
}

function ringSvg(eaten, target, st) {
  const r = 50, c = 2 * Math.PI * r, frac = Math.min(eaten / target, 1);
  const color = st === 'good' ? 'var(--primary)' : `var(--${st})`;
  return `<svg class="ring" width="120" height="120" viewBox="0 0 120 120" role="img" aria-label="${fmt0(eaten)} จาก ${fmt0(target)} kcal">
    <circle cx="60" cy="60" r="${r}" fill="none" stroke="var(--line)" stroke-width="12"/>
    <circle cx="60" cy="60" r="${r}" fill="none" stroke="${color}" stroke-width="12" stroke-linecap="round"
      stroke-dasharray="${(frac * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 60 60)"/>
    <text x="60" y="58" text-anchor="middle" font-size="24" font-weight="700" fill="var(--text)">${fmt0(eaten)}</text>
    <text x="60" y="80" text-anchor="middle" font-size="12" fill="var(--muted)">/ ${fmt0(target)} kcal</text></svg>`;
}
function targetCard(tot, t) {
  const st = status(tot.kcal, num(t.kcal));
  const left = num(t.kcal) - tot.kcal;
  const leftText = left >= 0 ? `เหลืออีก ${fmt0(left)} kcal` : `เกินเป้า ${fmt0(-left)} kcal`;
  const macros = MACROS.map(({ key, label, color }) => {
    const target = num(t[key]);
    if (!target) return `<div class="macro"><div class="macro-head"><span>${label}</span><small>${fmt(tot[key])} g</small></div></div>`;
    const ms = status(tot[key], target);
    const pct = Math.min(tot[key] / target, 1) * 100;
    return `<div class="macro"><div class="macro-head"><span>${label}</span><small class="${ms === 'good' ? '' : ms}">${fmt(tot[key])} / ${fmt(target)} g</small></div>
      <div class="bar"><i style="width:${pct.toFixed(1)}%;background:${color}"></i></div></div>`;
  }).join('');
  const top = t.special
    ? `<div class="target-top"><span class="tag special">เฉพาะวันนี้</span><span>${t.base ? `ค่าตั้งต้น ${fmt0(num(t.base.kcal))} kcal · ` : ''}แตะเพื่อแก้ ›</span></div>`
    : `<div class="target-top"><span></span><span>แตะเพื่อตั้งเป้าหมายเฉพาะวันนี้ ›</span></div>`;
  return `<div class="card target-wrap${t.special ? ' special' : ''}" id="targetTap">${top}<div class="target">${ringSvg(tot.kcal, num(t.kcal), st)}
    <div class="target-info"><div class="left ${st}">${leftText}</div>${macros}</div></div></div>`;
}
// No target for this day: either none set yet, or the day is before the first "From date".
function setTargetsCard(tot, first) {
  const hint = first ? `ยังไม่มีเป้าหมายในวันนี้ (เป้าหมายเริ่ม${fromLabel(first.from)})` : 'ตั้งเป้าหมายจาก TDEE เพื่อดูว่าเหลืออีกเท่าไร';
  const btn = first ? '<button class="btn small" id="dayOnly">ตั้งเฉพาะวันนี้</button>' : '<button class="btn primary small" id="goSettings">ตั้งเป้าหมาย</button>';
  return `<div class="card set-targets"><div><b>${fmt0(tot.kcal)} kcal</b>
      <div class="hint" style="margin:2px 0 0">P ${fmt(tot.protein)} · C ${fmt(tot.carbs)} · F ${fmt(tot.fat)} g</div>
      <div class="hint" style="margin:6px 0 0">${hint}</div></div>
    ${btn}</div>`;
}
$('targetCard').addEventListener('click', (ev) => {
  if (ev.target.id === 'goSettings') { showView('settings'); return; }
  if (ev.target.closest('#targetTap') || ev.target.id === 'dayOnly') openDayTarget();
});

// One-day special target (sheet from the Today target card)
const dtDialog = $('dayTargetDialog');
const dtForm = $('dayTargetForm');
async function openDayTarget() {
  const t = (await targetFor(currentDate)) || { base: null, special: false };
  $('dayTargetDate').textContent = `${thaiDate(currentDate)} · ใช้เฉพาะวันนี้`;
  for (const k of TARGET_KEYS) dtForm[k].value = num(t[k]) || '';
  $('dayTargetBase').textContent = t.base ? `ค่าตั้งต้นของวันนี้: ${targetText(t.base)}` : 'ยังไม่มีค่าตั้งต้น';
  $('dayTargetReset').hidden = !t.special;
  dtDialog.showModal();
}
dtForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const t = { date: currentDate };
  for (const k of TARGET_KEYS) t[k] = num(dtForm[k].value);
  if (!t.kcal || TARGET_KEYS.some((k) => t[k] < 0)) { toast('กรุณาใส่แคลอรี่และค่าที่ไม่ติดลบ'); return; }
  try {
    const days = (await getDayTargets()).filter((d) => d.date !== currentDate);
    await DB.setSetting('dayTargets', [...days, t]);
    dtDialog.close();
    toast('ตั้งเป้าหมายเฉพาะวันนี้แล้ว');
    renderToday();
  } catch (err) {
    toast(saveErrMsg(err));
  }
});
$('dayTargetReset').addEventListener('click', async () => {
  await DB.setSetting('dayTargets', (await getDayTargets()).filter((d) => d.date !== currentDate));
  dtDialog.close();
  toast('กลับไปใช้ค่าตั้งต้นแล้ว');
  renderToday();
});
$('dayTargetCancel').addEventListener('click', () => dtDialog.close());

// ---------- My foods helpers ----------
const MACRO_KEYS = ['kcal', 'protein', 'carbs', 'fat'];
const norm = (name) => name.trim().toLowerCase().replace(/\s+/g, ' ');
function rankFoods(foods, q) {
  const nq = norm(q);
  return foods
    .filter((f) => !nq || f.nameLower.includes(nq))
    .sort((a, b) => (b.favourite - a.favourite)
      || ((nq && a.nameLower.startsWith(nq)) ? -1 : 0) - ((nq && b.nameLower.startsWith(nq)) ? -1 : 0)
      || (b.useCount || 0) - (a.useCount || 0)
      || (b.lastUsed || 0) - (a.lastUsed || 0));
}
// Save or update the My foods item matching this name (per-portion values).
// A scanned barcode matches first, so a renamed product keeps its barcode.
async function rememberFood(name, per, barcode = null) {
  const nameLower = norm(name);
  const existing = (barcode && (await DB.byIndex('foods', 'barcode', barcode))[0])
    || (await DB.byIndex('foods', 'nameLower', nameLower))[0];
  const food = {
    ...(existing || { id: uid(), favourite: 0, useCount: 0, source: barcode ? 'barcode' : 'manual', barcode: null }),
    ...(barcode ? { barcode } : {}),
    name: name.trim(), nameLower, ...per,
    useCount: (existing ? existing.useCount || 0 : 0) + 1,
    lastUsed: Date.now(),
  };
  await DB.put('foods', food);
  return food;
}

// ---------- Photos ----------
const PHOTO_MAX = 1080, PHOTO_QUALITY = 0.7;
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image')); };
    img.src = url;
  });
}
// Resize to 1080 px on the long side, JPEG ~70% (keeps storage small).
async function resizePhoto(file) {
  const img = await loadImage(file);
  const scale = Math.min(1, PHOTO_MAX / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', PHOTO_QUALITY));
}
// Photos are stored as ArrayBuffer + type: Safari (private mode, some versions)
// cannot store Blob objects in IndexedDB. Older records may still hold a Blob.
function photoBlob(p) {
  if (!p) return null;
  if (p.image instanceof Blob) return p.image;
  if (p.data) return new Blob([p.data], { type: p.type || 'image/jpeg' });
  return null;
}
async function photoRecord(id, blob) {
  return { id, data: await blob.arrayBuffer(), type: blob.type || 'image/jpeg', createdAt: Date.now() };
}
const photoUrls = new Map(); // photoId -> object URL (cache for thumbnails)
async function photoUrl(id) {
  if (!id) return null;
  if (photoUrls.has(id)) return photoUrls.get(id);
  const blob = photoBlob(await DB.get('photos', id));
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  photoUrls.set(id, url);
  return url;
}
async function deletePhoto(id) {
  if (!id) return;
  await DB.remove('photos', id);
  if (photoUrls.has(id)) { URL.revokeObjectURL(photoUrls.get(id)); photoUrls.delete(id); }
}

// ---------- S2 Add / edit food ----------
let pendingPhoto = null;   // { blob, url } chosen in this sheet, not saved yet
let keepPhotoId = null;    // existing photo kept while editing
let allFoods = [];

function readPer() {
  const per = {};
  for (const k of MACRO_KEYS) per[k] = num(form[k].value);
  return per;
}
function updateTotalLine() {
  const portion = num(form.portion.value) || 1;
  const per = readPer();
  $('totalLine').textContent = portion === 1 ? '' :
    `รวม ${fmt(portion)} ที่: ${fmt0(per.kcal * portion)} kcal · P ${fmt(per.protein * portion)} · C ${fmt(per.carbs * portion)} · F ${fmt(per.fat * portion)}`;
}
function renderSuggestions() {
  const q = $('foodSearch').value;
  const list = rankFoods(allFoods, q).slice(0, q ? 8 : 5);
  $('suggestLabel').hidden = !list.length && !q.trim();
  $('suggestLabel').textContent = q.trim() ? 'จากอาหารของฉัน' : 'ใช้บ่อย';
  let html = list.map((f) => `<button type="button" class="suggest" data-id="${f.id}">
      <span class="star${f.favourite ? '' : ' off'}">★</span><span class="nm">${escapeHtml(f.name)}</span><span class="kc">${fmt0(f.kcal)} kcal</span></button>`).join('');
  if (q.trim() && !list.some((f) => f.nameLower === norm(q))) {
    html += `<button type="button" class="suggest new" data-new="1"><span class="star off">＋</span><span class="nm">ใช้ชื่อ “${escapeHtml(q.trim())}”</span></button>`;
  }
  $('suggestions').innerHTML = html;
}
function showPhoto(url) {
  $('photoPreview').hidden = !url;
  $('photoImg').src = url || '';
  showAi();
}

// ---------- B1–B3 AI nutrition from the photo (Release 2, Sprint 4) ----------
let ai = { used: null, limit: 20 };
const AI_MSG = {
  not_food: 'AI ไม่เห็นอาหารในรูปนี้ ลองถ่ายใหม่ หรือกรอกเอง (ไม่นับโควต้า)',
  unsure: 'AI ไม่แน่ใจว่าเป็นอาหารอะไร ลองถ่ายให้ชัดขึ้น หรือกรอกเอง (ไม่นับโควต้า)',
  ai_busy: 'ตอนนี้ AI มีคนใช้เยอะ ลองใหม่อีกสักครู่ (ไม่นับโควต้า)',
  offline: 'ไม่มีอินเทอร์เน็ต ใช้ AI ไม่ได้ตอนนี้',
  not_configured: 'AI ยังไม่พร้อมใช้งาน (ยังไม่ได้ใส่คีย์ AI)',
  ai_failed: 'AI ประเมินไม่สำเร็จ ลองใหม่ หรือกรอกเอง (ไม่นับโควต้า)',
};
const aiFull = () => ai.used != null && ai.used >= ai.limit;
function aiCountText() {
  if (ai.used == null) return '';
  return aiFull() ? `ใช้ AI ครบ ${ai.limit}/${ai.limit} ครั้งแล้ววันนี้ กรอกเองหรือลองใหม่พรุ่งนี้` : `ใช้ AI วันนี้ ${ai.used}/${ai.limit} ครั้ง`;
}
function paintAi() {
  for (const id of ['aiCount', 'labelCount']) { $(id).textContent = aiCountText(); $(id).classList.toggle('full', aiFull()); }
  $('aiBtn').disabled = aiFull() || $('aiBtn').classList.contains('busy');
  $('labelBtn').classList.toggle('disabled', aiFull() || $('labelBtn').classList.contains('busy'));
  $('labelInput').disabled = aiFull();
}
function setAiNote(text, ok = false) {
  const n = $('aiNote'); n.textContent = text || ''; n.hidden = !text; n.classList.toggle('ok', ok);
}
async function loadAiUsage() {
  const r = await Backend.aiUsage();
  if (!r.error) ai = { used: r.used, limit: r.limit };
  paintAi();
  return r;
}
function showAi() {
  const on = !!pendingPhoto && !planCtx;
  $('aiBox').hidden = !on;
  if (!on) { setAiNote(''); return; }
  paintAi();
  loadAiUsage();
}
function clearAiMarks() { form.querySelectorAll('.ai-filled').forEach((i) => i.classList.remove('ai-filled')); }
$('aiBtn').addEventListener('click', async () => {
  if (!pendingPhoto || aiFull()) return;
  const btn = $('aiBtn');
  btn.classList.add('busy'); btn.disabled = true; btn.textContent = '✨ AI กำลังดูรูป…';
  setAiNote('');
  const r = await Backend.aiEstimate(pendingPhoto.blob, 'meal');
  btn.classList.remove('busy'); btn.textContent = '✨ ให้ AI ประเมินโภชนาการจากรูป';
  if (r.used != null) ai = { used: r.used, limit: r.limit || 20 };
  paintAi();
  if (r.error) { if (r.error !== 'quota') setAiNote(AI_MSG[r.error] || AI_MSG.ai_failed); return; }
  const x = r.result;
  clearAiMarks();
  if (!form.name.value.trim()) { form.name.value = x.name; form.name.classList.add('ai-filled'); }
  form.portion.value = 1;
  for (const k of MACRO_KEYS) { form[k].value = x[k]; form[k].classList.add('ai-filled'); }
  updateTotalLine();
  setAiNote(`✨ AI ประเมิน: ${x.name}${x.portion ? ` (${x.portion})` : ''}\nค่าเป็นการประมาณ โดยเฉพาะปริมาณ กรุณาตรวจและแก้ก่อนบันทึก`, true);
});
form.addEventListener('input', (ev) => ev.target.classList && ev.target.classList.remove('ai-filled'));
let planCtx = null; // { date, meal } when S2 adds a new food to the week plan
async function openDialog(entry, ctx = null) {
  form.reset();
  planCtx = ctx;
  document.querySelector('#entryDialog label.photo-btn').hidden = !!ctx;
  form.time.closest('.row').hidden = !!ctx;
  editingId = entry ? entry.id : null;
  pendingPhoto = null;
  keepPhotoId = entry ? entry.photoId || null : null;
  setScanned(null);
  clearAiMarks(); setAiNote('');
  $('dialogTitle').textContent = ctx ? 'เพิ่มในแผน' : entry ? 'แก้ไขอาหาร' : 'เพิ่มอาหาร';
  $('deleteBtn').hidden = !entry;
  $('searchBox').hidden = !!entry;
  $('foodSearch').value = '';
  const now = new Date();
  const time = entry ? entry.time : `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  form.time.value = time;
  form.meal.value = ctx ? ctx.meal : entry ? entry.meal : guessMeal(time);
  form.portion.value = entry ? num(entry.portion) || 1 : 1;
  if (entry) {
    form.name.value = entry.name;
    const portion = num(entry.portion) || 1;
    const per = entry.per || Object.fromEntries(MACRO_KEYS.map((k) => [k, num(entry[k]) / portion]));
    for (const k of MACRO_KEYS) form[k].value = Math.round(per[k] * 10) / 10;
  }
  showPhoto(keepPhotoId ? await photoUrl(keepPhotoId) : null);
  allFoods = await DB.all('foods');
  renderSuggestions();
  updateTotalLine();
  dialog.showModal();
}
function fillFromFood(f) {
  form.name.value = f.name;
  for (const k of MACRO_KEYS) form[k].value = f[k] || '';
  form.portion.value = 1;
  $('foodSearch').value = '';
  renderSuggestions();
  updateTotalLine();
}
$('foodSearch').addEventListener('input', renderSuggestions);
$('suggestions').addEventListener('click', (ev) => {
  const b = ev.target.closest('.suggest');
  if (!b) return;
  if (b.dataset.new) { form.name.value = $('foodSearch').value.trim(); $('foodSearch').value = ''; renderSuggestions(); form.kcal.focus(); return; }
  const f = allFoods.find((x) => x.id === b.dataset.id);
  if (f) { fillFromFood(f); setScanned(null); }
});
form.addEventListener('input', (ev) => { if (ev.target.name === 'portion' || MACRO_KEYS.includes(ev.target.name)) updateTotalLine(); });
$('photoInput').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  try {
    const blob = await resizePhoto(file);
    if (pendingPhoto) URL.revokeObjectURL(pendingPhoto.url);
    pendingPhoto = { blob, url: URL.createObjectURL(blob) };
    showPhoto(pendingPhoto.url);
  } catch {
    toast('เปิดรูปนี้ไม่ได้');
  }
});
$('photoRemove').addEventListener('click', () => {
  if (pendingPhoto) { URL.revokeObjectURL(pendingPhoto.url); pendingPhoto = null; }
  keepPhotoId = null;
  showPhoto(null);
});
function stepPortion(d) {
  const v = Math.max(0.5, Math.round(((num(form.portion.value) || 1) + d) * 2) / 2);
  form.portion.value = v;
  updateTotalLine();
}
$('portionMinus').addEventListener('click', () => stepPortion(-0.5));
$('portionPlus').addEventListener('click', () => stepPortion(0.5));

// ---------- S3 Barcode scan (ZXing on the camera, Open Food Facts for product data) ----------
let scannedBarcode = null; // barcode of the product filled into the S2 form, saved with My foods
function setScanned(code, info, offerLabel = false) {
  scannedBarcode = code;
  $('scanInfo').hidden = !info;
  $('scanInfo').textContent = info || '';
  showLabelAi(offerLabel);
}

// ---------- B4 Barcode not found → AI reads the nutrition label (Release 2, Sprint 5) ----------
function showLabelAi(on) {
  $('labelBox').hidden = !on;
  setLabelNote('');
  if (on) { paintAi(); loadAiUsage(); }
}
function setLabelNote(text, ok = false) {
  const n = $('labelNote'); n.textContent = text || ''; n.hidden = !text; n.classList.toggle('ok', ok);
}
$('labelInput').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file || aiFull()) return;
  const btn = $('labelBtn');
  btn.classList.add('busy', 'disabled'); btn.firstChild.textContent = '✨ AI กำลังอ่านฉลาก…';
  setLabelNote('');
  let r;
  try { r = await Backend.aiEstimate(await resizePhoto(file), 'label'); } catch { r = { error: 'ai_failed' }; }
  btn.classList.remove('busy', 'disabled'); btn.firstChild.textContent = '✨ ถ่ายรูปฉลากโภชนาการ ให้ AI อ่าน';
  if (r.used != null) ai = { used: r.used, limit: r.limit || 20 };
  paintAi();
  if (r.error) {
    if (r.error !== 'quota') setLabelNote(r.error === 'no_label' ? 'AI อ่านฉลากโภชนาการในรูปนี้ไม่ได้ ถ่ายให้เห็นตารางโภชนาการชัด ๆ หรือกรอกเอง (ไม่นับโควต้า)' : AI_MSG[r.error] || AI_MSG.ai_failed);
    return;
  }
  const x = r.result;
  clearAiMarks();
  if (!form.name.value.trim()) { form.name.value = x.name; form.name.classList.add('ai-filled'); }
  form.portion.value = 1;
  for (const k of MACRO_KEYS) { form[k].value = x[k]; form[k].classList.add('ai-filled'); }
  updateTotalLine();
  setLabelNote(`✨ AI อ่านฉลาก: ${x.name}${x.portion ? ` · 1 ที่ = ${x.portion}` : ''}\nตรวจตัวเลขกับฉลากก่อนบันทึก แอปจะจำบาร์โค้ดนี้ไว้ครั้งหน้า`, true);
});
const scanDialog = $('scanDialog');
let scanReader = null, scanBusy = false;
let zxingLoad = null;
function loadZXing() {
  if (window.ZXing) return Promise.resolve();
  if (!zxingLoad) {
    zxingLoad = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/zxing.min.js';
      s.onload = resolve;
      s.onerror = () => { zxingLoad = null; reject(new Error('load')); };
      document.head.appendChild(s);
    });
  }
  return zxingLoad;
}
function stopCamera() {
  if (scanReader) { try { scanReader.reset(); } catch { /* already stopped */ } scanReader = null; }
  const v = $('scanVideo');
  if (v.srcObject) { v.srcObject.getTracks().forEach((t) => t.stop()); v.srcObject = null; }
}
async function openScanner() {
  scanBusy = false;
  $('scanCode').value = '';
  $('scanMsg').textContent = 'กำลังเปิดกล้อง…';
  scanDialog.showModal();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    $('scanMsg').textContent = 'เปิดกล้องไม่ได้ พิมพ์เลขบาร์โค้ดด้านล่างแทน';
    return;
  }
  try {
    await loadZXing();
    if (!scanDialog.open) return;
    const Z = window.ZXing;
    const hints = new Map([[Z.DecodeHintType.POSSIBLE_FORMATS,
      [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.CODE_128]]]);
    scanReader = new Z.BrowserMultiFormatReader(hints, 200);
    await scanReader.decodeFromConstraints({ video: { facingMode: 'environment' } }, $('scanVideo'), (result) => {
      if (result && !scanBusy) lookupBarcode(result.getText());
    });
    if (scanDialog.open) $('scanMsg').textContent = '';
  } catch (err) {
    console.warn('camera', err);
    stopCamera();
    $('scanMsg').textContent = err && err.name === 'NotAllowedError'
      ? 'ไม่ได้รับอนุญาตให้ใช้กล้อง พิมพ์เลขบาร์โค้ดด้านล่างแทน'
      : 'เปิดกล้องไม่ได้ พิมพ์เลขบาร์โค้ดด้านล่างแทน';
  }
}
function closeScanner() { stopCamera(); if (scanDialog.open) scanDialog.close(); }
scanDialog.addEventListener('close', stopCamera);
$('scanBtn').addEventListener('click', openScanner);
$('scanCancel').addEventListener('click', closeScanner);
$('scanForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const code = $('scanCode').value.replace(/\D/g, '');
  if (code.length < 6) { toast('เลขบาร์โค้ดสั้นเกินไป'); return; }
  lookupBarcode(code);
});

// Open Food Facts: free, no key. Values per serving when the product has them, else per 100 g/ml.
const OFF_URL = 'https://world.openfoodfacts.org/api/v2/product/';
async function fetchOFF(code) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`${OFF_URL}${code}.json?fields=product_name,product_name_th,product_name_en,brands,serving_size,nutriments`, { signal: ctrl.signal });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return data.status === 1 && data.product ? data.product : null;
  } finally {
    clearTimeout(timer);
  }
}
function productToFood(p) {
  const n = p.nutriments || {};
  const pick = (key, unit) => {
    const v = n[`${key}_${unit}`];
    return v === undefined || v === '' ? null : num(v);
  };
  const kcalOf = (unit) => pick('energy-kcal', unit) ?? (pick('energy', unit) != null ? pick('energy', unit) / 4.184 : null);
  const unit = kcalOf('serving') != null ? 'serving' : '100g';
  const r1 = (v) => Math.round((v || 0) * 10) / 10;
  const name = (p.product_name_th || p.product_name || p.product_name_en || '').trim();
  const brand = (p.brands || '').split(',')[0].trim();
  return {
    name: brand && name && !name.toLowerCase().includes(brand.toLowerCase()) ? `${name} (${brand})` : name || brand,
    kcal: r1(kcalOf(unit)), protein: r1(pick('proteins', unit)), carbs: r1(pick('carbohydrates', unit)), fat: r1(pick('fat', unit)),
    hasNutrition: kcalOf(unit) != null,
    basis: unit === 'serving' ? `ต่อ 1 หน่วยบริโภค${p.serving_size ? ` (${p.serving_size})` : ''}` : 'ต่อ 100 g/ml ปรับจำนวนตามที่กินจริง',
  };
}
async function lookupBarcode(code) {
  if (scanBusy) return;
  scanBusy = true;
  stopCamera();
  $('scanMsg').textContent = `พบบาร์โค้ด ${code} กำลังค้นหา…`;
  try {
    // 1) My foods first: works offline and keeps your own edits.
    const mine = (await DB.byIndex('foods', 'barcode', code))[0];
    if (mine) {
      closeScanner();
      fillFromFood(mine);
      setScanned(code, `จากอาหารของฉัน · บาร์โค้ด ${code}`);
      return;
    }
    // 2) Open Food Facts.
    let product = null, offline = false;
    try { product = await fetchOFF(code); } catch (err) { console.warn('OFF', err); offline = true; }
    closeScanner();
    if (product) {
      const f = productToFood(product);
      form.name.value = f.name;
      for (const k of MACRO_KEYS) form[k].value = f.hasNutrition ? f[k] : '';
      form.portion.value = 1;
      $('foodSearch').value = '';
      renderSuggestions();
      updateTotalLine();
      setScanned(code, f.hasNutrition
        ? `จาก Open Food Facts · ${f.basis} · ตรวจค่าก่อนบันทึก`
        : 'พบชื่อสินค้าใน Open Food Facts แต่ไม่มีข้อมูลโภชนาการ กรุณากรอกจากฉลาก หรือให้ AI อ่านฉลาก', !f.hasNutrition);
      (f.hasNutrition ? form.portion : form.kcal).focus();
    } else {
      setScanned(code, offline
        ? `ค้นหาออนไลน์ไม่ได้ (ไม่มีเน็ต?) กรอกจากฉลากได้ แอปจะจำบาร์โค้ด ${code} ไว้ให้`
        : `ไม่พบบาร์โค้ด ${code} ใน Open Food Facts กรอกจากฉลาก หรือให้ AI อ่านฉลาก แอปจะจำไว้ครั้งหน้า`, !offline);
      form.name.focus();
    }
  } catch (err) {
    console.error(err);
    closeScanner();
    toast('ค้นหาบาร์โค้ดไม่สำเร็จ');
  }
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const btn = form.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    await saveEntry();
  } catch (err) {
    if (!err.code) console.error(err);
    toast(saveErrMsg(err));
  } finally {
    btn.disabled = false;
  }
});
async function saveEntry() {
  const name = form.name.value.trim();
  if (!name) return;
  const portion = num(form.portion.value);
  if (portion <= 0) { toast('จำนวนต้องมากกว่า 0'); return; }
  const per = readPer();
  if (MACRO_KEYS.some((k) => per[k] < 0)) { toast('ค่าต้องไม่ติดลบ'); return; }
  if (planCtx) {
    const food = await rememberFood(name, per, scannedBarcode);
    await addPlanItem(planCtx.date, planCtx.meal, { ...per, name, foodId: food.id }, portion);
    dialog.close();
    renderPlan();
    return;
  }
  const old = editingId ? await DB.get('entries', editingId) : null;

  // Photo: save the new one, drop a replaced or removed one.
  let photoId = keepPhotoId;
  if (pendingPhoto) {
    photoId = uid();
    await DB.put('photos', await photoRecord(photoId, pendingPhoto.blob));
    URL.revokeObjectURL(pendingPhoto.url);
    pendingPhoto = null;
  }
  if (old && old.photoId && old.photoId !== photoId) await deletePhoto(old.photoId);

  const food = await rememberFood(name, per, scannedBarcode);
  const entry = {
    ...(old || {}),
    id: editingId || uid(),
    date: old ? old.date : currentDate,
    name, meal: form.meal.value, time: form.time.value,
    portion, per,
    kcal: per.kcal * portion, protein: per.protein * portion, carbs: per.carbs * portion, fat: per.fat * portion,
    foodId: food.id, photoId: photoId || null,
    updatedAt: Date.now(),
  };
  await DB.put('entries', entry);
  dialog.close();
  renderToday();
}
$('deleteBtn').addEventListener('click', async () => {
  if (editingId && confirm('ลบรายการนี้?')) {
    const old = await DB.get('entries', editingId);
    if (old && old.photoId) await deletePhoto(old.photoId);
    await DB.remove('entries', editingId);
    if (old && old.planId) {
      const plan = await DB.get('plans', old.planId);
      if (plan) await DB.put('plans', { ...plan, done: false, entryId: null });
    }
    dialog.close();
    renderToday();
  }
});
$('cancelBtn').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => { if (pendingPhoto) { URL.revokeObjectURL(pendingPhoto.url); pendingPhoto = null; } });
$('addBtn').addEventListener('click', () => openDialog());
$('meals').addEventListener('click', async (ev) => {
  const ate = ev.target.closest('.ate-btn');
  if (ate) { await ateIt(ate.dataset.plan); return; }
  const btn = ev.target.closest('.entry:not(.planned)');
  if (!btn) return;
  const entry = await DB.get('entries', btn.dataset.id);
  if (entry) openDialog(entry);
});
$('prevDay').addEventListener('click', () => { currentDate = shiftDate(currentDate, -1); renderToday(); });
$('nextDay').addEventListener('click', () => { currentDate = shiftDate(currentDate, 1); renderToday(); });
$('dayLabel').addEventListener('click', () => { currentDate = todayStr(); renderToday(); });

// ---------- S7 My foods ----------
const foodsDialog = $('foodsDialog');
const feDialog = $('foodEditDialog');
const feForm = $('foodEditForm');
let editingFoodId = null;
async function renderFoods() {
  allFoods = await DB.all('foods');
  const list = rankFoods(allFoods, $('foodsSearch').value);
  $('foodsList').innerHTML = list.length ? list.map((f) => `<div class="food-row">
      <button class="star-btn${f.favourite ? '' : ' off'}" data-star="${f.id}" aria-label="รายการโปรด">★</button>
      <button class="open" data-id="${f.id}"><span class="nm">${escapeHtml(f.name)}</span><small>${fmt0(f.kcal)} kcal ›</small></button></div>`).join('')
    : `<p class="empty">${allFoods.length ? 'ไม่พบอาหารที่ค้นหา' : 'ยังไม่มีอาหาร<br>อาหารที่คุณบันทึกจะถูกจำไว้ที่นี่อัตโนมัติ'}</p>`;
}
$('openFoods').addEventListener('click', async () => { $('foodsSearch').value = ''; await renderFoods(); foodsDialog.showModal(); });
$('foodsClose').addEventListener('click', () => { foodsDialog.close(); renderSettings(); });
$('foodsSearch').addEventListener('input', renderFoods);
$('foodsList').addEventListener('click', async (ev) => {
  const star = ev.target.closest('[data-star]');
  if (star) {
    const f = await DB.get('foods', star.dataset.star);
    f.favourite = f.favourite ? 0 : 1;
    await DB.put('foods', f);
    renderFoods();
    return;
  }
  const open = ev.target.closest('.open');
  if (!open) return;
  const f = await DB.get('foods', open.dataset.id);
  if (!f) return;
  editingFoodId = f.id;
  feForm.name.value = f.name;
  for (const k of MACRO_KEYS) feForm[k].value = f[k] ?? '';
  feDialog.showModal();
});
feForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = await DB.get('foods', editingFoodId);
  const name = feForm.name.value.trim();
  if (!f || !name) return;
  const clash = (await DB.byIndex('foods', 'nameLower', norm(name))).find((x) => x.id !== f.id);
  if (clash) { toast('มีอาหารชื่อนี้อยู่แล้ว'); return; }
  f.name = name; f.nameLower = norm(name);
  for (const k of MACRO_KEYS) f[k] = num(feForm[k].value);
  await DB.put('foods', f);
  feDialog.close();
  renderFoods();
});
$('foodEditCancel').addEventListener('click', () => feDialog.close());
$('foodDeleteBtn').addEventListener('click', async () => {
  if (editingFoodId && confirm('ลบออกจากอาหารของฉัน? (รายการที่บันทึกไปแล้วยังอยู่)')) {
    await DB.remove('foods', editingFoodId);
    feDialog.close();
    renderFoods();
  }
});

// ---------- S4 Summary (week Monday–Sunday or calendar month; each day vs its own target) ----------
// Chart colours (ning, CR-4): under 95% orange, 95–105% green, over 105% red.
function chartStatus(eaten, target) {
  const r = eaten / target;
  return r > 1.05 ? 'over' : r >= 0.95 ? 'good' : 'under';
}
const WEEKDAYS = ['จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส', 'อา'];
const KCAL_PER_KG = 7700; // rough energy in 1 kg of body fat
let summaryMode = 'week';
let summaryStart = mondayOf(todayStr());
let summaryToken = 0;
const monthStart = (dateStr) => `${dateStr.slice(0, 7)}-01`;
function shiftMonth(first, n) { const d = toDate(first); d.setMonth(d.getMonth() + n, 1); return todayStr(d); }
function periodDates(start, mode) {
  const len = mode === 'week' ? 7 : new Date(toDate(start).getFullYear(), toDate(start).getMonth() + 1, 0).getDate();
  return Array.from({ length: len }, (_, i) => shiftDate(start, i));
}
function periodTitle(start, mode) {
  const today = todayStr();
  if (mode === 'month') {
    const cur = monthStart(today);
    if (start === cur) return 'เดือนนี้';
    if (start === shiftMonth(cur, -1)) return 'เดือนที่แล้ว';
    return 'สรุปเดือน';
  }
  const thisWeek = mondayOf(today);
  if (start === thisWeek) return 'สัปดาห์นี้';
  if (start === shiftDate(thisWeek, -7)) return 'สัปดาห์ที่แล้ว';
  if (start === shiftDate(thisWeek, 7)) return 'สัปดาห์หน้า';
  return 'สรุปสัปดาห์';
}
function periodRange(start, mode) {
  if (mode === 'month') return toDate(start).toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });
  const a = toDate(start), b = toDate(shiftDate(start, 6));
  const end = b.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
  const first = a.getMonth() === b.getMonth() ? String(a.getDate()) : a.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
  return `${first} – ${end}`;
}
async function loadDays(dates) {
  const [periods, specials] = await Promise.all([getPeriods(), getDayTargets()]);
  return Promise.all(dates.map(async (date) => {
    const entries = await DB.byIndex('entries', 'date', date);
    const tot = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
    for (const e of entries) for (const k of TARGET_KEYS) tot[k] += num(e[k]);
    const target = specials.find((d) => d.date === date) || periodFor(periods, date);
    return { date, logged: entries.length > 0, tot, target };
  }));
}
function kcalChartSvg(days) {
  const month = days.length > 7;
  const W = 340, H = month ? 190 : 210, L = 34, T = 16, B = month ? 24 : 40, plotH = H - T - B, slot = (W - L) / days.length;
  const top = Math.max(500, ...days.map((d) => d.tot.kcal), ...days.map((d) => (d.target ? num(d.target.kcal) : 0)));
  const step = top > 3000 ? 1000 : 500;
  const max = Math.ceil((top * 1.08) / step) * step;
  const y = (v) => T + plotH - (v / max) * plotH;
  const today = todayStr();
  let svg = '';
  for (let v = 0; v <= max; v += step) {
    svg += `<line x1="${L}" x2="${W}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--line)" stroke-width="1"/>
      <text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${v >= 1000 ? `${v / 1000}k` : v}</text>`;
  }
  days.forEach((d, i) => {
    const x0 = L + i * slot, cx = x0 + slot / 2, bw = slot * (month ? 0.7 : 0.56);
    const t = d.target ? num(d.target.kcal) : 0;
    if (d.logged) {
      const st = t ? chartStatus(d.tot.kcal, t) : null;
      const color = st ? `var(--${st})` : 'var(--primary)';
      const h = Math.max(T + plotH - y(d.tot.kcal), 2);
      svg += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${(T + plotH - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="${month ? 1.5 : 4}" fill="${color}"/>`;
      if (!month) svg += `<text x="${cx.toFixed(1)}" y="${(Math.min(T + plotH - h, t ? y(t) : Infinity) - 5).toFixed(1)}" text-anchor="middle" font-size="10" fill="var(--text)">${fmt0(d.tot.kcal)}</text>`;
    }
    if (t) svg += `<line x1="${(x0 + slot * 0.08).toFixed(1)}" x2="${(x0 + slot * 0.92).toFixed(1)}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}" stroke="var(--text)" stroke-width="${month ? 1.5 : 2}" stroke-dasharray="${month ? '2 2' : '4 3'}"/>`;
    const isToday = d.date === today;
    const lc = isToday ? 'var(--primary)' : 'var(--muted)';
    const fw = isToday ? 700 : 400;
    const dayNum = toDate(d.date).getDate();
    if (!month) {
      svg += `<text x="${cx.toFixed(1)}" y="${H - 22}" text-anchor="middle" font-size="12" font-weight="${fw}" fill="${lc}">${WEEKDAYS[i]}</text>
        <text x="${cx.toFixed(1)}" y="${H - 7}" text-anchor="middle" font-size="11" font-weight="${fw}" fill="${lc}">${dayNum}</text>`;
    } else if (dayNum === 1 || dayNum % 5 === 0 || isToday) {
      svg += `<text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10" font-weight="${fw}" fill="${lc}">${dayNum}</text>`;
    }
    svg += `<rect class="bar-hit" data-date="${d.date}" x="${x0.toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${H}" fill="transparent"/>`;
  });
  const label = days.filter((d) => d.logged).map((d) => `${toDate(d.date).getDate()}: ${fmt0(d.tot.kcal)} kcal${d.target ? ` เป้า ${fmt0(num(d.target.kcal))}` : ''}`).join(', ');
  return `<svg class="week-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label || 'ไม่มีข้อมูล'}">${svg}</svg>`;
}
// Running balance (eaten − target) over logged days that have a target, drawn up to today.
function balanceChartSvg(days, points) {
  const W = 340, H = 150, L = 40, T = 12, B = 22, plotH = H - T - B, slot = (W - L) / days.length;
  const vals = points.map((p) => p.bal);
  let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const span = Math.max(hi - lo, 500);
  const step = span > 6000 ? 2000 : span > 2500 ? 1000 : 500;
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  if (hi === lo) hi = lo + step;
  const y = (v) => T + plotH - ((v - lo) / (hi - lo)) * plotH;
  const x = (i) => L + i * slot + slot / 2;
  let svg = '';
  for (let v = lo; v <= hi; v += step) {
    svg += `<line x1="${L}" x2="${W}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--line)" stroke-width="1" ${v === 0 ? 'stroke-dasharray="4 3" style="stroke:var(--muted)"' : ''}/>
      <text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${v > 0 ? '+' : ''}${Math.abs(v) >= 1000 ? `${v / 1000}k` : v}</text>`;
  }
  if (points.length) {
    const path = points.map((p, k) => `${k ? 'L' : 'M'}${x(p.i).toFixed(1)} ${y(p.bal).toFixed(1)}`).join(' ');
    const area = `${path} L${x(points[points.length - 1].i).toFixed(1)} ${y(0).toFixed(1)} L${x(points[0].i).toFixed(1)} ${y(0).toFixed(1)} Z`;
    const last = points[points.length - 1];
    const color = last.bal > 0 ? 'var(--over)' : 'var(--good)';
    svg += `<path d="${area}" fill="${color}" opacity=".12"/><path d="${path}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>`;
    svg += points.map((p) => `<circle cx="${x(p.i).toFixed(1)}" cy="${y(p.bal).toFixed(1)}" r="${days.length > 7 ? 2 : 3.5}" fill="${color}"/>`).join('');
  }
  const month = days.length > 7;
  days.forEach((d, i) => {
    const n = toDate(d.date).getDate();
    if (!month || n === 1 || n % 5 === 0) svg += `<text x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="10" fill="var(--muted)">${month ? n : WEEKDAYS[i]}</text>`;
  });
  return `<svg class="week-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="ยอดสะสม ${points.map((p) => fmt0(p.bal)).join(', ')}">${svg}</svg>`;
}
function balanceCard(days, mode) {
  const today = todayStr();
  const past = days.filter((d) => d.date <= today);
  const counted = days.filter((d) => d.logged && d.target && num(d.target.kcal));
  if (!counted.length) return `<p class="card-title">ยอดสะสม</p><p class="hint center">ยังไม่มีวันที่บันทึกและมีเป้าหมายใน${mode === 'week' ? 'สัปดาห์' : 'เดือน'}นั้น</p>`;
  let bal = 0;
  const points = [];
  days.forEach((d, i) => {
    if (d.logged && d.target && num(d.target.kcal)) { bal += d.tot.kcal - num(d.target.kcal); points.push({ i, bal }); }
  });
  const eaten = counted.reduce((s, d) => s + d.tot.kcal, 0);
  const target = counted.reduce((s, d) => s + num(d.target.kcal), 0);
  const over = bal > 0;
  const kg = Math.abs(bal) / KCAL_PER_KG;
  const logged = past.filter((d) => d.logged).length;
  const protein = counted.filter((d) => num(d.target.protein));
  const proteinMet = protein.filter((d) => d.tot.protein >= num(d.target.protein)).length;
  return `<p class="card-title">ยอดสะสม<small>นับเฉพาะวันที่บันทึก</small></p>
    <div class="balance ${over ? 'over' : 'good'}"><b>${over ? 'เกิน' : 'ขาด'} ${fmt0(Math.abs(bal))} kcal</b><span>≈ ${kg < 0.1 ? kg.toFixed(2) : kg.toFixed(1)} kg</span></div>
    <p class="hint" style="margin:2px 0 8px">กินรวม ${fmt0(eaten)} จากเป้ารวม ${fmt0(target)} kcal ใน ${counted.length} วัน</p>
    ${balanceChartSvg(days, points)}
    <div class="stats" style="margin-top:10px">
      <div class="stat"><b class="${logged < past.length ? 'warn' : ''}">${logged}/${past.length}</b><small>วันที่บันทึก${logged < past.length ? ' · ยอดอาจดูขาดเกินจริง' : ''}</small></div>
      <div class="stat"><b>${protein.length ? `${proteinMet}/${protein.length}` : '–'}</b><small>วันที่โปรตีนถึงเป้า</small></div>
    </div>`;
}
async function renderSummary() {
  const token = ++summaryToken;
  for (const b of document.querySelectorAll('#summaryMode button')) b.classList.toggle('on', b.dataset.mode === summaryMode);
  $('weekTitle').textContent = periodTitle(summaryStart, summaryMode);
  $('weekSub').textContent = periodRange(summaryStart, summaryMode);
  const days = await loadDays(periodDates(summaryStart, summaryMode));
  if (token !== summaryToken) return;
  $('weekChart').innerHTML = kcalChartSvg(days);
  $('weekBalance').innerHTML = balanceCard(days, summaryMode);
}
function resetSummaryStart() { summaryStart = summaryMode === 'week' ? mondayOf(todayStr()) : monthStart(todayStr()); }
$('prevWeek').addEventListener('click', () => { summaryStart = summaryMode === 'week' ? shiftDate(summaryStart, -7) : shiftMonth(summaryStart, -1); renderSummary(); });
$('nextWeek').addEventListener('click', () => { summaryStart = summaryMode === 'week' ? shiftDate(summaryStart, 7) : shiftMonth(summaryStart, 1); renderSummary(); });
$('weekLabel').addEventListener('click', () => { resetSummaryStart(); renderSummary(); });
$('summaryMode').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-mode]');
  if (!b || b.dataset.mode === summaryMode) return;
  summaryMode = b.dataset.mode;
  resetSummaryStart();
  renderSummary();
});
$('weekChart').addEventListener('click', (ev) => {
  const hit = ev.target.closest('[data-date]');
  if (!hit) return;
  currentDate = hit.dataset.date;
  showView('today');
});

// ---------- S5 Week plan + S6 pick food ----------
let planWeek = mondayOf(todayStr());
let planToken = 0;
const MEAL_SHORT = { breakfast: 'เช้า', lunch: 'กลางวัน', dinner: 'เย็น', snack: 'ของว่าง' };
async function addPlanItem(date, meal, food, portion = 1) {
  const item = {
    id: uid(), date, meal, foodId: food.foodId || food.id || null, name: food.name, portion,
    kcal: num(food.kcal) * portion, protein: num(food.protein) * portion, carbs: num(food.carbs) * portion, fat: num(food.fat) * portion,
    done: false, entryId: null, order: Date.now(),
  };
  await DB.put('plans', item);
  return item;
}
async function loadPlanWeek(monday) {
  const dates = Array.from({ length: 7 }, (_, i) => shiftDate(monday, i));
  const [periods, specials] = await Promise.all([getPeriods(), getDayTargets()]);
  return Promise.all(dates.map(async (date) => ({
    date,
    items: (await DB.byIndex('plans', 'date', date)).sort((a, b) => (a.order || 0) - (b.order || 0)),
    target: specials.find((d) => d.date === date) || periodFor(periods, date),
  })));
}
async function renderPlan() {
  const token = ++planToken;
  $('planTitle').textContent = periodTitle(planWeek, 'week');
  $('planSub').textContent = periodRange(planWeek, 'week');
  const days = await loadPlanWeek(planWeek);
  if (token !== planToken) return;
  const today = todayStr();
  $('planDays').innerHTML = days.map((d, i) => {
    const kcal = d.items.reduce((s, x) => s + num(x.kcal), 0);
    const t = d.target ? num(d.target.kcal) : 0;
    const st = t && kcal ? status(kcal, t) : '';
    const label = `${WEEKDAYS[i]} ${toDate(d.date).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })}`;
    const slots = MEALS.map(({ key }) => `<div class="slot"><span class="slot-label">${MEAL_SHORT[key]}</span>
        <div class="slot-items">${d.items.filter((x) => x.meal === key).map((x) => `<div class="plan-item${x.done ? ' done' : ''}">
          <span class="nm">${x.done ? '✓ ' : ''}${escapeHtml(x.name)}</span><small>${fmt0(num(x.kcal))}</small>
          <button type="button" class="x" data-del="${x.id}" aria-label="ลบ ${escapeHtml(x.name)}">✕</button></div>`).join('')}</div>
        <button type="button" class="slot-add" data-date="${d.date}" data-meal="${key}" aria-label="เพิ่มอาหารมื้อ${MEAL_SHORT[key]}">＋</button></div>`).join('');
    return `<div class="card plan-day${d.date === today ? ' today' : ''}"><div class="plan-head"><b>${label}</b>
      <span class="kc ${st}">${fmt0(kcal)}${t ? ` / ${fmt0(t)}` : ''} kcal</span></div>${slots}</div>`;
  }).join('');
}
$('prevPlanWeek').addEventListener('click', () => { planWeek = shiftDate(planWeek, -7); renderPlan(); });
$('nextPlanWeek').addEventListener('click', () => { planWeek = shiftDate(planWeek, 7); renderPlan(); });
$('planLabel').addEventListener('click', () => { planWeek = mondayOf(todayStr()); renderPlan(); });
$('planDays').addEventListener('click', async (ev) => {
  const del = ev.target.closest('[data-del]');
  if (del) {
    await DB.remove('plans', del.dataset.del);
    renderPlan();
    return;
  }
  const add = ev.target.closest('.slot-add');
  if (add) openPicker({ date: add.dataset.date, meal: add.dataset.meal });
});
// Copy last week: fill only slots (day + meal) that are still empty.
$('copyLastWeek').addEventListener('click', async () => {
  const [prev, cur] = await Promise.all([loadPlanWeek(shiftDate(planWeek, -7)), loadPlanWeek(planWeek)]);
  const taken = new Set(cur.flatMap((d) => d.items.map((x) => `${d.date}|${x.meal}`)));
  let n = 0;
  for (const d of prev) {
    const date = shiftDate(d.date, 7);
    for (const x of d.items) {
      if (taken.has(`${date}|${x.meal}`)) continue;
      await DB.put('plans', { ...x, id: uid(), date, done: false, entryId: null, order: Date.now() + n });
      n += 1;
    }
  }
  toast(n ? `คัดลอก ${n} รายการ` : 'ไม่มีอะไรให้คัดลอก (สัปดาห์ที่แล้วว่าง หรือช่องเต็มแล้ว)');
  renderPlan();
});
// "Ate it" on Today: log the planned food now and mark the plan item done.
async function ateIt(planId) {
  const plan = await DB.get('plans', planId);
  if (!plan || plan.done) return;
  const now = new Date();
  const portion = num(plan.portion) || 1;
  const entry = {
    id: uid(), date: plan.date, meal: plan.meal, name: plan.name,
    time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
    portion, per: Object.fromEntries(MACRO_KEYS.map((k) => [k, num(plan[k]) / portion])),
    kcal: num(plan.kcal), protein: num(plan.protein), carbs: num(plan.carbs), fat: num(plan.fat),
    foodId: plan.foodId || null, photoId: null, planId: plan.id, updatedAt: Date.now(),
  };
  await DB.put('entries', entry);
  await DB.put('plans', { ...plan, done: true, entryId: entry.id });
  toast(`บันทึก ${plan.name} แล้ว`);
  renderToday();
}
// S6 pick food for a plan slot
const pickDialog = $('pickDialog');
let pickCtx = null, pickFoods = [];
async function openPicker(ctx) {
  pickCtx = ctx;
  $('pickTitle').textContent = `มื้อ${MEAL_SHORT[ctx.meal]} · ${toDate(ctx.date).toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short' })}`;
  $('pickSearch').value = '';
  pickFoods = await DB.all('foods');
  renderPickList();
  pickDialog.showModal();
}
function renderPickList() {
  const list = rankFoods(pickFoods, $('pickSearch').value).slice(0, 40);
  $('pickList').innerHTML = list.length ? list.map((f) => `<button type="button" class="suggest" data-id="${f.id}">
      <span class="star${f.favourite ? '' : ' off'}">★</span><span class="nm">${escapeHtml(f.name)}</span><span class="kc">${fmt0(f.kcal)} kcal</span></button>`).join('')
    : `<p class="empty">${pickFoods.length ? 'ไม่พบในอาหารของฉัน' : 'ยังไม่มีอาหารของฉัน'}<br>แตะ “เพิ่มอาหารใหม่” ด้านล่าง</p>`;
}
$('pickSearch').addEventListener('input', renderPickList);
$('pickCancel').addEventListener('click', () => pickDialog.close());
$('pickList').addEventListener('click', async (ev) => {
  const b = ev.target.closest('.suggest');
  if (!b) return;
  const f = pickFoods.find((x) => x.id === b.dataset.id);
  if (!f) return;
  await addPlanItem(pickCtx.date, pickCtx.meal, f, 1);
  pickDialog.close();
  toast(`เพิ่ม ${f.name} ในแผนแล้ว`);
  renderPlan();
});
$('pickNew').addEventListener('click', () => {
  const ctx = pickCtx;
  pickDialog.close();
  openDialog(null, ctx);
});

// ---------- S8 Settings ----------
const tForm = $('targetsForm');
async function renderSettings() {
  const periods = await getPeriods();
  const today = todayStr();
  const current = periodFor(periods, today);
  fillTargetForm(current, mondayOf(today));
  renderPeriods(periods, current);
  Backend.aiUsage().then((r) => { $('aiToday').textContent = r.error ? '–' : `${r.used}/${r.limit} ครั้ง`; });
  const last = await DB.getSetting('lastBackupAt');
  const days = last ? Math.floor((Date.now() - last) / 86400000) : null;
  $('lastBackup').textContent = last == null ? 'ยังไม่เคยสำรอง' : days === 0 ? 'ล่าสุดวันนี้' : `ล่าสุด ${days} วันที่แล้ว`;
  const foodsN = (await DB.all('foods')).length;
  $('foodsCount').textContent = foodsN ? `${foodsN} รายการ ›` : '›';
}
function fillTargetForm(p, from) {
  tForm.from.value = from;
  for (const k of TARGET_KEYS) tForm[k].value = p ? p[k] || '' : '';
  updateMacroCheck();
}
function renderPeriods(periods, current) {
  $('periodsBox').hidden = !periods.length;
  const today = todayStr();
  $('periodsList').innerHTML = [...periods].reverse().map((p) => {
    const tag = p === current ? '<span class="tag now">ใช้อยู่</span>' : p.from > today ? '<span class="tag next">ล่วงหน้า</span>' : '';
    return `<div class="list-row period" data-from="${p.from}"><div class="info"><b>${fromLabel(p.from)}</b>${tag}<small>${targetText(p)}</small></div>
      <button type="button" class="del-btn" data-del="${p.from}">ลบ</button></div>`;
  }).join('');
}
$('periodsList').addEventListener('click', async (ev) => {
  const periods = await getPeriods();
  const del = ev.target.closest('[data-del]');
  if (del) {
    if (!confirm(`ลบเป้าหมาย${fromLabel(del.dataset.del)}?`)) return;
    await DB.setSetting('targetPeriods', periods.filter((p) => p.from !== del.dataset.del));
    toast('ลบแล้ว');
    renderSettings();
    return;
  }
  const row = ev.target.closest('.period');
  if (!row) return;
  const p = periods.find((x) => x.from === row.dataset.from);
  fillTargetForm(p, p.from === EARLIEST ? mondayOf(todayStr()) : p.from);
  if (p.from === EARLIEST) tForm.from.value = '';
  tForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
  toast('แก้ไขค่าแล้วกดบันทึกเป้าหมาย');
});
function updateMacroCheck() {
  const p = num(tForm.protein.value), c = num(tForm.carbs.value), f = num(tForm.fat.value), k = num(tForm.kcal.value);
  const sum = p * 4 + c * 4 + f * 9;
  if (!sum) { $('macroCheck').textContent = ''; return; }
  const diff = k ? ` (ต่างจากเป้า ${fmt0(Math.abs(sum - k))} kcal)` : '';
  $('macroCheck').textContent = `รวมจากสารอาหาร: ${fmt0(sum)} kcal${diff}`;
}
tForm.addEventListener('input', updateMacroCheck);
tForm.addEventListener('submit', (ev) => ev.preventDefault());
$('saveTargets').addEventListener('click', async () => {
  const t = {};
  for (const k of ['kcal', 'protein', 'carbs', 'fat']) {
    const v = tForm[k].value;
    if (v !== '' && num(v) < 0) { toast('ค่าต้องไม่ติดลบ'); return; }
    t[k] = num(v);
  }
  if (!t.kcal) { toast('กรุณาใส่เป้าหมายแคลอรี่'); tForm.kcal.focus(); return; }
  // Empty date while editing the first period keeps it "since the start".
  t.from = tForm.from.value || EARLIEST;
  try {
    const periods = (await getPeriods()).filter((p) => p.from !== t.from);
    await DB.setSetting('targetPeriods', [...periods, t].sort((a, b) => a.from.localeCompare(b.from)));
    toast(t.from === EARLIEST ? 'บันทึกเป้าหมายแล้ว' : `บันทึกเป้าหมาย${fromLabel(t.from)}แล้ว`);
    renderSettings();
  } catch (err) {
    toast(saveErrMsg(err));
  }
});

// ---------- Backup / restore ----------
const blobToDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
const dataUrlToBlob = async (url) => (await fetch(url)).blob();

async function buildBackup() {
  const data = { app: 'meal-tracking', version: 2, exportedAt: new Date().toISOString() };
  for (const s of DB.STORES) {
    const rows = await DB.all(s);
    if (s === 'photos') {
      for (const p of rows) {
        const blob = photoBlob(p);
        if (blob) p.image = await blobToDataUrl(blob);
        delete p.data;
      }
    }
    data[s] = rows;
  }
  return data;
}
$('exportBtn').addEventListener('click', async () => {
  const data = await buildBackup();
  const name = `meal-tracking-backup-${todayStr()}.json`;
  const file = new File([JSON.stringify(data)], name, { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'สำรองข้อมูลมื้ออาหาร' });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
    await DB.setSetting('lastBackupAt', Date.now());
    toast('สำรองข้อมูลแล้ว');
    renderSettings();
  } catch (err) {
    if (err.name !== 'AbortError') toast('สำรองข้อมูลไม่สำเร็จ');
  }
});

// Read a backup file (Release 1 or 2). Returns the data, or null after telling the person.
async function readBackupFile(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.entries)) throw new Error('bad file');
    return data;
  } catch {
    toast('ไฟล์นี้ไม่ใช่ไฟล์สำรองของแอป');
    return null;
  }
}
// Add a backup to this account. Same ids are overwritten, so importing twice makes no duplicates.
async function importBackup(data, mode = 'merge') {
  let count = 0;
  for (const s of DB.STORES) {
    if (!Array.isArray(data[s])) continue;
    if (mode === 'replace') await DB.clear(s);
    const rows = [];
    for (const row of data[s]) {
      if (s === 'photos' && typeof row.image === 'string') {
        const blob = await dataUrlToBlob(row.image);
        row.data = await blob.arrayBuffer(); row.type = blob.type || 'image/jpeg';
        delete row.image;
      }
      if (s === 'entries' && row.portion == null) row.portion = 1;
      if (s === 'settings' && row.key === 'lastBackupAt') continue;
      rows.push(row);
    }
    if (rows.length) await DB.putMany(s, rows);
    if (s === 'entries') count = rows.length;
  }
  return count;
}
$('importInput').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  const data = await readBackupFile(file);
  if (!data) return;
  const rd = $('restoreDialog');
  $('restoreInfo').textContent = `พบ ${data.entries.length} รายการอาหาร` + (data.exportedAt ? ` · สำรองเมื่อ ${new Date(data.exportedAt).toLocaleDateString('th-TH')}` : '');
  rd.returnValue = '';
  rd.showModal();
  rd.addEventListener('close', async () => {
    const mode = rd.returnValue;
    if (mode !== 'merge' && mode !== 'replace') return;
    if (mode === 'replace' && !confirm('ข้อมูลเดิมในบัญชีนี้จะถูกลบทั้งหมด ยืนยัน?')) return;
    try {
      toast(`กู้คืน ${await importBackup(data, mode)} รายการแล้ว`);
    } catch (err) {
      if (!err.shown) toast(saveErrMsg(err));
    }
    renderSettings();
  }, { once: true });
});

// ---------- App update: clear cached files only (the data is in the cloud) ----------
const APP_VERSION = 16; // keep in step with CACHE in sw.js
$('appVersion').textContent = `เวอร์ชัน ${APP_VERSION}`;
$('refreshAppBtn').addEventListener('click', async () => {
  toast('กำลังล้างแคช…');
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch (err) {
    console.warn('clear cache', err);
  }
  // A new URL skips Safari's cached copy of the page.
  location.replace(`${location.pathname}?v=${Date.now()}`);
});

// ---------- start ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
// The first screen is chosen in auth.js (login or Today).
