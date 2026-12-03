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
    // test helpers
    _confirm(email) { const all = users(); const u = all.find((x) => x.email === email); if (u) u.confirmed = true; save('fake.users', all); },
  };
})();
