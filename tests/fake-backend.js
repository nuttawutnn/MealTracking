// Test double for backend.js: same functions, data kept in localStorage of the test browser.
// Default: one confirmed user "ning" (ning@example.com / password1) who is already logged in.
// Set localStorage 'fake.loggedOut' = '1' before load to start at the login screen.
(() => {
  const LS = window.localStorage;
  const load = (k, d) => { try { return JSON.parse(LS.getItem(k)) ?? d; } catch { return d; } };
  const save = (k, v) => LS.setItem(k, JSON.stringify(v));
  if (!LS.getItem('fake.users')) {
    save('fake.users', [{ id: 'u-ning', name: 'ning', email: 'ning@example.com', password: 'password1', confirmed: true }]);
    if (LS.getItem('fake.loggedOut') !== '1') save('fake.session', 'u-ning');
    // ning has already passed the first-login screen (C3) unless a test asks for it.
    if (LS.getItem('fake.newAccount') !== '1') save('fake.data.u-ning.settings', { welcomeDone: { key: 'welcomeDone', value: true } });
  }
  const users = () => load('fake.users', []);
  const pub = (u) => (u ? { id: u.id, email: u.email, name: u.name } : null);
  const offline = () => LS.getItem('fake.offline') === '1';
  const delay = () => new Promise((r) => setTimeout(r, 30));
  let listener = null;
  window.fakeMail = load('fake.mail', []); // emails the app asked to send
  const mail = (type, to) => { const m = load('fake.mail', []); m.push({ type, to }); save('fake.mail', m); };

  window.FakeBackend = {
    async currentUser() { return pub(users().find((u) => u.id === load('fake.session', null))); },
    onAuthChange(cb) {
      listener = cb;
      if (location.hash.includes('type=recovery')) setTimeout(() => cb('PASSWORD_RECOVERY', null), 0);
    },
    async checkSignup(name, email) {
      await delay(); if (offline()) return { error: 'offline' };
      const all = users();
      return {
        nameTaken: all.some((u) => u.name.trim().toLowerCase() === name.trim().toLowerCase()),
        emailTaken: all.some((u) => u.email.toLowerCase() === email.trim().toLowerCase()),
        full: all.length >= 10,
      };
    },
    async signUp(name, email, password) {
      await delay(); if (offline()) return { error: 'offline' };
      const all = users();
      if (all.length >= 10) return { error: 'full' };
      if (all.some((u) => u.name.toLowerCase() === name.toLowerCase())) return { error: 'name_taken' };
      if (all.some((u) => u.email.toLowerCase() === email.toLowerCase())) return { error: 'email_taken' };
      all.push({ id: `u-${all.length + 1}`, name, email, password, confirmed: false });
      save('fake.users', all); mail('signup', email);
      return { ok: true };
    },
    async signIn(login, password) {
      await delay(); if (offline()) return { error: 'offline' };
      const key = login.trim().toLowerCase();
      const u = users().find((x) => (login.includes('@') ? x.email.toLowerCase() : x.name.toLowerCase()) === key);
      if (!u || u.password !== password) return { error: 'bad_login' };
      if (!u.confirmed) return { error: 'not_confirmed' };
      save('fake.session', u.id);
      return { user: pub(u) };
    },
    async resendConfirm(email) { mail('signup', email); return { ok: true }; },
    async sendReset(email) { await delay(); if (offline()) return { error: 'offline' }; mail('reset', email); return { ok: true }; },
    async updatePassword(password) {
      const all = users(), id = load('fake.session', null) || load('fake.recovery', null);
      const u = all.find((x) => x.id === id); if (!u) return { error: 'unknown' };
      u.password = password; save('fake.users', all); save('fake.session', u.id);
      return { ok: true };
    },
    async signOut() { LS.removeItem('fake.session'); },
    // Sprint 3 data, kept per user in localStorage. 'fake.offline' makes every call fail like no internet.
    data: (() => {
      const me = () => { const id = load('fake.session', null); if (!id) throw Object.assign(new Error('signed out'), { code: 'unknown' }); return id; };
      const check = async () => { await delay(); if (offline()) throw Object.assign(new Error('Failed to fetch'), { code: 'offline' }); return me(); };
      const tkey = (u, t) => `fake.data.${u}.${t}`;
      const toUrl = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
      return {
        async load(t) { const u = await check(); return Object.values(load(tkey(u, t), {})); },
        async save(t, id, v) { const u = await check(); const m = load(tkey(u, t), {}); m[id] = v; save(tkey(u, t), m); },
        async saveMany(t, items) { const u = await check(); const m = load(tkey(u, t), {}); for (const x of items) m[x.id] = x.value; save(tkey(u, t), m); },
        async remove(t, id) { const u = await check(); const m = load(tkey(u, t), {}); delete m[id]; save(tkey(u, t), m); },
        async clear(t) { const u = await check(); save(tkey(u, t), {}); },
        async photoIds() { const u = await check(); return Object.keys(load(tkey(u, 'photos'), {})); },
        async photoGet(id) { const u = await check(); const url = load(tkey(u, 'photos'), {})[id]; return url ? (await fetch(url)).blob() : null; },
        async photoPut(id, blob) { const u = await check(); const url = await toUrl(blob); const m = load(tkey(u, 'photos'), {}); m[id] = url; save(tkey(u, 'photos'), m); },
        async photoRemove(id) { const u = await check(); const m = load(tkey(u, 'photos'), {}); delete m[id]; save(tkey(u, 'photos'), m); },
      };
    })(),
    // Sprint 4 AI. localStorage 'fake.ai' picks the answer: ok (default), not_food, unsure, busy, not_configured.
    async aiUsage() { await delay(); if (offline()) return { error: 'offline' }; return { used: Number(LS.getItem('fake.aiUsed') || 0), limit: 20 }; },
    async aiEstimate(blob, kind = 'meal') {
      await delay(); if (offline()) return { error: 'offline' };
      mail('ai', kind); // records each call
      const used = Number(LS.getItem('fake.aiUsed') || 0), limit = 20;
      if (used >= limit) return { error: 'quota', used, limit };
      const mode = LS.getItem('fake.ai') || 'ok';
      if (mode !== 'ok') return { error: mode === 'busy' ? 'ai_busy' : mode, used, limit };
      LS.setItem('fake.aiUsed', String(used + 1));
      return { used: used + 1, limit, result: kind === 'label'
        ? { name: 'เวเฟอร์ช็อกโกแลต', portion: '1 ซอง (30 g)', kcal: 160, protein: 2, carbs: 19, fat: 8.5, confidence: 'high' }
        : { name: 'ผัดกะเพราหมูสับไข่ดาว', portion: 'ประมาณ 1 จาน', kcal: 650, protein: 28, carbs: 70, fat: 28, confidence: 'medium' } };
    },
    // test helpers
    _confirm(email) { const all = users(); const u = all.find((x) => x.email === email); if (u) u.confirmed = true; save('fake.users', all); },
  };
})();
