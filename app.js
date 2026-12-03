const MEALS = [
  { key: 'breakfast', label: 'Breakfast' },
  { key: 'lunch', label: 'Lunch' },
  { key: 'dinner', label: 'Dinner' },
  { key: 'snack', label: 'Snack' },
];

const $ = (id) => document.getElementById(id);
const dialog = $('entryDialog');
const form = $('entryForm');
let currentDate = todayStr();
let editingId = null;

function todayStr(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function shiftDate(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return todayStr(new Date(y, m - 1, d + days));
}
function labelFor(dateStr) {
  const today = todayStr();
  if (dateStr === today) return 'Today';
  if (dateStr === shiftDate(today, -1)) return 'Yesterday';
  if (dateStr === shiftDate(today, 1)) return 'Tomorrow';
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
function guessMeal(time) {
  const h = Number(time.split(':')[0]);
  if (h < 10) return 'breakfast';
  if (h < 15) return 'lunch';
  if (h < 21) return 'dinner';
  return 'snack';
}
const num = (v) => (v === '' || v == null ? 0 : Number(v));
const fmt = (n) => (Math.round(n * 10) / 10).toLocaleString();
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let renderToken = 0;
async function render() {
  const token = ++renderToken;
  $('dayLabel').textContent = labelFor(currentDate);
  const loaded = await DB.byDate(currentDate);
  if (token !== renderToken) return; // a newer render started (e.g. fast day switching)
  const entries = loaded.sort((a, b) => a.time.localeCompare(b.time));

  const tot = entries.reduce((t, e) => ({
    kcal: t.kcal + num(e.kcal), protein: t.protein + num(e.protein),
    carbs: t.carbs + num(e.carbs), fat: t.fat + num(e.fat),
  }), { kcal: 0, protein: 0, carbs: 0, fat: 0 });
  $('totKcal').textContent = fmt(tot.kcal);
  $('totP').textContent = fmt(tot.protein);
  $('totC').textContent = fmt(tot.carbs);
  $('totF').textContent = fmt(tot.fat);

  const container = $('meals');
  if (!entries.length) {
    container.innerHTML = '<p class="empty">Nothing logged yet.<br>Tap + to add what you ate.</p>';
    return;
  }
  container.innerHTML = MEALS.map(({ key, label }) => {
    const items = entries.filter((e) => e.meal === key);
    if (!items.length) return '';
    const kcal = items.reduce((s, e) => s + num(e.kcal), 0);
    return `<section class="meal-group">
      <h3>${label}<small>${fmt(kcal)} kcal</small></h3>
      ${items.map((e) => `<button class="entry" data-id="${e.id}">
        <div class="name"><div>${escapeHtml(e.name)}</div>
          <div class="macros">${e.time} · P ${fmt(num(e.protein))} · C ${fmt(num(e.carbs))} · F ${fmt(num(e.fat))}</div></div>
        <div class="kcal">${fmt(num(e.kcal))} kcal</div>
      </button>`).join('')}
    </section>`;
  }).join('');
}

function openDialog(entry) {
  form.reset();
  editingId = entry ? entry.id : null;
  $('dialogTitle').textContent = entry ? 'Edit food' : 'Add food';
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
  if (!entry) form.name.focus();
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const entry = {
    id: editingId || (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random())),
    date: currentDate,
    name: form.name.value.trim(),
    meal: form.meal.value,
    time: form.time.value,
    kcal: num(form.kcal.value),
    protein: num(form.protein.value),
    carbs: num(form.carbs.value),
    fat: num(form.fat.value),
    updatedAt: Date.now(),
  };
  if (!entry.name) return;
  await DB.put(entry);
  dialog.close();
  render();
});

$('deleteBtn').addEventListener('click', async () => {
  if (editingId && confirm('Delete this food?')) {
    await DB.remove(editingId);
    dialog.close();
    render();
  }
});
$('cancelBtn').addEventListener('click', () => dialog.close());
$('addBtn').addEventListener('click', () => openDialog());
$('meals').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('.entry');
  if (!btn) return;
  const entry = (await DB.byDate(currentDate)).find((e) => e.id === btn.dataset.id);
  if (entry) openDialog(entry);
});
$('prevDay').addEventListener('click', () => { currentDate = shiftDate(currentDate, -1); render(); });
$('nextDay').addEventListener('click', () => { currentDate = shiftDate(currentDate, 1); render(); });
$('dayLabel').addEventListener('click', () => { currentDate = todayStr(); render(); });

$('exportBtn').addEventListener('click', async () => {
  const data = { app: 'meal-tracking', version: 1, exportedAt: new Date().toISOString(), entries: await DB.all() };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `meal-tracking-backup-${todayStr()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('importInput').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.entries)) throw new Error('No entries found');
    for (const e of data.entries) await DB.put(e);
    alert(`Restored ${data.entries.length} foods.`);
    render();
  } catch (err) {
    alert(`Could not restore this file: ${err.message}`);
  }
  ev.target.value = '';
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
render();
