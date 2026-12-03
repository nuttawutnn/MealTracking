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
const BACKUP_WARN_DAYS = 14;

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
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => (t.hidden = true), 2500);
}
async function getTargets() {
  const t = await DB.getSetting('targets');
  return t && num(t.kcal) > 0 ? t : null;
}

// ---------- tabs ----------
function showView(name) {
  for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== `view-${name}`;
  for (const t of document.querySelectorAll('.tab')) t.classList.toggle('on', t.dataset.view === name);
  if (name === 'today') renderToday();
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
  const [loaded, targets] = await Promise.all([DB.byIndex('entries', 'date', currentDate), getTargets()]);
  if (token !== renderToken) return; // a newer render started (fast day switching)
  const entries = loaded.sort((a, b) => a.time.localeCompare(b.time));
  const tot = entries.reduce((t, e) => ({
    kcal: t.kcal + num(e.kcal), protein: t.protein + num(e.protein), carbs: t.carbs + num(e.carbs), fat: t.fat + num(e.fat),
  }), { kcal: 0, protein: 0, carbs: 0, fat: 0 });

  $('targetCard').innerHTML = targets ? targetCard(tot, targets) : setTargetsCard(tot);

  const container = $('meals');
  if (!entries.length) {
    container.innerHTML = '<p class="empty">ยังไม่มีรายการ<br>แตะ + เพื่อบันทึกสิ่งที่กิน</p>';
    return;
  }
  container.innerHTML = MEALS.map(({ key, label }) => {
    const items = entries.filter((e) => e.meal === key);
    if (!items.length) return '';
    const kcal = items.reduce((s, e) => s + num(e.kcal), 0);
    return `<section class="meal-group"><h3>${label}<small>${fmt0(kcal)} kcal</small></h3>
      ${items.map((e) => `<button class="entry" data-id="${e.id}">
        <div class="name"><div>${escapeHtml(e.name)}</div>
          <div class="macros">${e.time} · P ${fmt(num(e.protein))} · C ${fmt(num(e.carbs))} · F ${fmt(num(e.fat))}</div></div>
        <div class="kcal">${fmt0(num(e.kcal))}</div></button>`).join('')}
    </section>`;
  }).join('');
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
  return `<div class="card target">${ringSvg(tot.kcal, num(t.kcal), st)}
    <div class="target-info"><div class="left ${st}">${leftText}</div>${macros}</div></div>`;
}
function setTargetsCard(tot) {
  return `<div class="card set-targets"><div><b>${fmt0(tot.kcal)} kcal</b>
      <div class="hint" style="margin:2px 0 0">P ${fmt(tot.protein)} · C ${fmt(tot.carbs)} · F ${fmt(tot.fat)} g</div>
      <div class="hint" style="margin:6px 0 0">ตั้งเป้าหมายจาก TDEE เพื่อดูว่าเหลืออีกเท่าไร</div></div>
    <button class="btn primary small" id="goSettings">ตั้งเป้าหมาย</button></div>`;
}
$('targetCard').addEventListener('click', (ev) => { if (ev.target.id === 'goSettings') showView('settings'); });

// ---------- S2 Add / edit (basic; full version in sprint 2) ----------
function openDialog(entry) {
  form.reset();
  editingId = entry ? entry.id : null;
  $('dialogTitle').textContent = entry ? 'แก้ไขอาหาร' : 'เพิ่มอาหาร';
  $('deleteBtn').hidden = !entry;
  const now = new Date();
  const time = entry ? entry.time : `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  form.time.value = time;
  form.meal.value = entry ? entry.meal : guessMeal(time);
  if (entry) {
    form.name.value = entry.name;
    for (const k of ['kcal', 'protein', 'carbs', 'fat']) form[k].value = entry[k] ?? '';
  }
  dialog.showModal();
}
form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const old = editingId ? await DB.get('entries', editingId) : null;
  const entry = {
    ...(old || {}),
    id: editingId || uid(),
    date: old ? old.date : currentDate,
    name: form.name.value.trim(),
    meal: form.meal.value,
    time: form.time.value,
    portion: old ? num(old.portion) || 1 : 1,
    kcal: num(form.kcal.value), protein: num(form.protein.value), carbs: num(form.carbs.value), fat: num(form.fat.value),
    updatedAt: Date.now(),
  };
  if (!entry.name) return;
  await DB.put('entries', entry);
  dialog.close();
  renderToday();
});
$('deleteBtn').addEventListener('click', async () => {
  if (editingId && confirm('ลบรายการนี้?')) {
    await DB.remove('entries', editingId);
    dialog.close();
    renderToday();
  }
});
$('cancelBtn').addEventListener('click', () => dialog.close());
$('addBtn').addEventListener('click', () => openDialog());
$('meals').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('.entry');
  if (!btn) return;
  const entry = await DB.get('entries', btn.dataset.id);
  if (entry) openDialog(entry);
});
$('prevDay').addEventListener('click', () => { currentDate = shiftDate(currentDate, -1); renderToday(); });
$('nextDay').addEventListener('click', () => { currentDate = shiftDate(currentDate, 1); renderToday(); });
$('dayLabel').addEventListener('click', () => { currentDate = todayStr(); renderToday(); });

// ---------- S8 Settings ----------
const tForm = $('targetsForm');
async function renderSettings() {
  const t = (await DB.getSetting('targets')) || {};
  for (const k of ['kcal', 'protein', 'carbs', 'fat']) tForm[k].value = t[k] || '';
  updateMacroCheck();
  const last = await DB.getSetting('lastBackupAt');
  const days = last ? Math.floor((Date.now() - last) / 86400000) : null;
  $('lastBackup').textContent = last == null ? 'ยังไม่เคยสำรอง' : days === 0 ? 'ล่าสุดวันนี้' : `ล่าสุด ${days} วันที่แล้ว`;
  const hasData = (await DB.all('entries')).length > 0;
  const warn = $('backupWarn');
  warn.hidden = !(hasData && (last == null || days > BACKUP_WARN_DAYS));
  warn.textContent = (last == null ? 'ยังไม่เคยสำรองข้อมูล' : `ไม่ได้สำรองข้อมูลมา ${days} วัน`) +
    ' iPhone อาจล้างข้อมูลเว็บที่ไม่ได้ใช้นาน แนะนำให้สำรองไว้';
}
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
  await DB.setSetting('targets', t);
  toast('บันทึกเป้าหมายแล้ว');
});

// ---------- Backup / restore ----------
const blobToDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
const dataUrlToBlob = async (url) => (await fetch(url)).blob();

async function buildBackup() {
  const data = { app: 'meal-tracking', version: 2, exportedAt: new Date().toISOString() };
  for (const s of DB.STORES) {
    const rows = await DB.all(s);
    if (s === 'photos') {
      for (const p of rows) if (p.image instanceof Blob) p.image = await blobToDataUrl(p.image);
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

$('importInput').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text());
    if (!Array.isArray(data.entries)) throw new Error('bad file');
  } catch {
    toast('ไฟล์นี้ไม่ใช่ไฟล์สำรองของแอป');
    return;
  }
  const rd = $('restoreDialog');
  $('restoreInfo').textContent = `พบ ${data.entries.length} รายการอาหาร` + (data.exportedAt ? ` · สำรองเมื่อ ${new Date(data.exportedAt).toLocaleDateString('th-TH')}` : '');
  rd.returnValue = '';
  rd.showModal();
  rd.addEventListener('close', async () => {
    const mode = rd.returnValue;
    if (mode !== 'merge' && mode !== 'replace') return;
    if (mode === 'replace' && !confirm('ข้อมูลเดิมในเครื่องจะถูกลบทั้งหมด ยืนยัน?')) return;
    let count = 0;
    for (const s of DB.STORES) {
      if (!Array.isArray(data[s])) continue;
      if (mode === 'replace') await DB.clear(s);
      for (const row of data[s]) {
        if (s === 'photos' && typeof row.image === 'string') row.image = await dataUrlToBlob(row.image);
        if (s === 'entries' && row.portion == null) row.portion = 1;
        if (s === 'settings' && row.key === 'lastBackupAt') continue;
        await DB.put(s, row);
        if (s === 'entries') count++;
      }
    }
    toast(`กู้คืน ${count} รายการแล้ว`);
    renderSettings();
  }, { once: true });
});

// ---------- start ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
showView('today');
