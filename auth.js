// Release 2, Sprint 2: register, login, check email, forgot and new password (A1–A5).
const Auth = (() => {
  const NAME_RE = /^[\p{L}\p{M}\p{N} _-]{2,20}$/u;
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const PANELS = ['loginForm', 'registerForm', 'checkEmail', 'forgotForm', 'newPassForm', 'welcome'];
  let user = null, started = false, lastEmail = '';
  const MSG = {
    offline: 'ไม่มีอินเทอร์เน็ต ลองใหม่อีกครั้ง',
    unknown: 'เกิดข้อผิดพลาด ลองใหม่อีกครั้ง',
    bad_login: 'ชื่อ/อีเมล หรือรหัสผ่านไม่ถูกต้อง',
    not_confirmed: 'กรุณายืนยันอีเมลก่อน (แตะลิงก์ในอีเมลที่ใช้สมัคร)',
    full: 'จำนวนผู้ใช้เต็มแล้ว (สูงสุด 10 คน)',
    weak_password: 'รหัสผ่านต้องมีอย่างน้อย 8 ตัว',
  };

  function show(panel) {
    document.body.classList.add('signed-out');
    $('view-auth').hidden = false;
    for (const id of PANELS) $(id).hidden = id !== panel;
    for (const id of ['loginErr', 'registerErr', 'newPassErr', 'welcomeErr']) $(id).hidden = true;
    $('resendBtn').hidden = true;
    window.scrollTo(0, 0);
  }
  async function enterApp(u) {
    if (!user || !u || user.id !== u.id) DB.reset(); // never show the last person's data
    user = u;
    renderAccount();
    if (await isNewAccount()) { $('welcomeName').textContent = user.name || ''; show('welcome'); return; }
    openApp();
  }
  function openApp() {
    document.body.classList.remove('signed-out');
    $('view-auth').hidden = true;
    showView('today');
  }
  // C3: an empty account that has not chosen yet gets the import offer once.
  async function isNewAccount() {
    try {
      if (await DB.getSetting('welcomeDone')) return false;
      const lists = await Promise.all(['entries', 'foods', 'plans'].map((s) => DB.all(s)));
      const empty = lists.every((l) => l.length === 0) && !(await DB.getSetting('targetPeriods'));
      if (!empty) DB.setSetting('welcomeDone', true).catch(() => {});
      return empty;
    } catch {
      return false; // cannot reach the cloud: open the app, it shows the no-internet bar
    }
  }
  function renderAccount() {
    if (!user) return;
    const name = user.name || user.email;
    $('acctName').textContent = name;
    $('acctEmail').textContent = user.email || '';
    $('acctAvatar').textContent = (name[0] || '?').toUpperCase();
  }
  function setMsg(id, text, ok = false) {
    const el = $(id); el.textContent = text || ''; el.hidden = !text; el.classList.toggle('ok', ok);
  }
  const busy = (form, on) => form.querySelectorAll('button').forEach((b) => (b.disabled = on));

  // ---------- A1 Login ----------
  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, login = f.login.value.trim(), password = f.password.value;
    if (!login || !password) return setMsg('loginErr', 'กรุณากรอกชื่อ/อีเมล และรหัสผ่าน');
    busy(f, true);
    const r = await Backend.signIn(login, password);
    busy(f, false);
    if (r.error) {
      setMsg('loginErr', MSG[r.error] || MSG.bad_login);
      $('resendBtn').hidden = !(r.error === 'not_confirmed' && login.includes('@'));
      lastEmail = login;
      return;
    }
    f.reset();
    enterApp(r.user);
  });
  $('resendBtn').addEventListener('click', async () => {
    const r = await Backend.resendConfirm(lastEmail);
    toast(r.error ? (MSG[r.error] || MSG.unknown) : 'ส่งอีเมลยืนยันแล้ว');
  });
  // Each visit to Register or Forgot starts with an empty form.
  function fresh(id) {
    const f = $(id); f.reset();
    f.querySelectorAll('.fieldmsg').forEach((m) => { m.hidden = true; m.textContent = ''; });
    f.querySelectorAll('input').forEach((i) => i.classList.remove('err'));
    show(id);
  }
  $('goRegister').addEventListener('click', () => fresh('registerForm'));
  $('goForgot').addEventListener('click', () => fresh('forgotForm'));
  document.querySelectorAll('.back-login').forEach((b) => b.addEventListener('click', () => show('loginForm')));

  // ---------- A2 Register ----------
  const rf = $('registerForm');
  let checked = { name: null, email: null };
  function localCheck() {
    const name = rf.name.value.trim(), email = rf.email.value.trim();
    const p1 = rf.password.value, p2 = rf.password2.value;
    return {
      name: !name ? '' : NAME_RE.test(name) ? null : 'ชื่อต้องยาว 2–20 ตัว ใช้ตัวอักษร ตัวเลข เว้นวรรค _ หรือ - เท่านั้น',
      email: !email ? '' : EMAIL_RE.test(email) ? null : 'รูปแบบอีเมลไม่ถูกต้อง',
      pass: !p1 ? '' : p1.length < 8 ? MSG.weak_password : p2 && p1 !== p2 ? 'รหัสผ่านทั้งสองช่องไม่ตรงกัน' : null,
    };
  }
  async function serverCheck() {
    const name = rf.name.value.trim(), email = rf.email.value.trim();
    const local = localCheck();
    if (local.name !== null || local.email !== null) return null;
    const r = await Backend.checkSignup(name, email);
    if (r.error) return r;
    checked = { name: name.toLowerCase(), email: email.toLowerCase() };
    return r;
  }
  function paint(r) {
    const local = localCheck();
    const name = rf.name.value.trim(), email = rf.email.value.trim();
    const nameErr = local.name || (r && r.nameTaken ? `ชื่อ "${name}" มีผู้ใช้แล้ว กรุณาเปลี่ยนชื่อ` : '');
    const emailErr = local.email || (r && r.emailTaken ? 'อีเมลนี้มีผู้ใช้แล้ว กรุณาใช้อีเมลอื่น' : '');
    setMsg('nameMsg', nameErr || (r && name ? '✓ ใช้ชื่อนี้ได้' : ''), !nameErr);
    setMsg('emailMsg', emailErr || (r && email ? '✓ ใช้อีเมลนี้ได้' : ''), !emailErr);
    setMsg('passMsg', local.pass || '');
    rf.name.classList.toggle('err', !!nameErr);
    rf.email.classList.toggle('err', !!emailErr);
    return !nameErr && !emailErr && !local.pass;
  }
  for (const n of ['name', 'email']) {
    rf[n].addEventListener('input', () => { setMsg(`${n}Msg`, ''); rf[n].classList.remove('err'); });
    rf[n].addEventListener('change', async () => {
      const r = await serverCheck();
      if (r && r.error) return setMsg('registerErr', MSG[r.error] || MSG.unknown);
      paint(r);
    });
  }
  for (const n of ['password', 'password2']) rf[n].addEventListener('change', () => setMsg('passMsg', localCheck().pass || ''));

  rf.addEventListener('submit', async (e) => {
    e.preventDefault();
    setMsg('registerErr', '');
    const name = rf.name.value.trim(), email = rf.email.value.trim(), password = rf.password.value;
    const local = localCheck();
    if (!name || !email || !password || !rf.password2.value) {
      paint(null);
      return setMsg('registerErr', 'กรุณากรอกให้ครบทุกช่อง');
    }
    if (local.name || local.email || local.pass) return paint(null);
    busy(rf, true);
    const r = await serverCheck();
    if (!r || r.error) { busy(rf, false); return setMsg('registerErr', MSG[(r && r.error) || 'unknown'] || MSG.unknown); }
    if (r.full) { busy(rf, false); paint(r); return setMsg('registerErr', MSG.full); }
    if (!paint(r)) { busy(rf, false); return; } // name or email taken: nothing is saved
    const s = await Backend.signUp(name, email, password);
    busy(rf, false);
    if (s.error) {
      if (s.error === 'name_taken') paint({ nameTaken: true });
      else if (s.error === 'email_taken') paint({ emailTaken: true });
      else setMsg('registerErr', MSG[s.error] || MSG.unknown);
      return;
    }
    lastEmail = email;
    $('sentTo').textContent = email;
    rf.reset(); ['nameMsg', 'emailMsg', 'passMsg'].forEach((id) => setMsg(id, ''));
    show('checkEmail');
  });
  $('resendSignup').addEventListener('click', async () => {
    const r = await Backend.resendConfirm(lastEmail);
    toast(r.error ? (MSG[r.error] || MSG.unknown) : 'ส่งอีเมลยืนยันอีกครั้งแล้ว');
  });

  // ---------- A4 Forgot password ----------
  $('forgotForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, email = f.email.value.trim();
    if (!EMAIL_RE.test(email)) return setMsg('forgotMsg', 'รูปแบบอีเมลไม่ถูกต้อง');
    busy(f, true);
    const r = await Backend.sendReset(email);
    busy(f, false);
    if (r.error) return setMsg('forgotMsg', MSG[r.error] || MSG.unknown);
    setMsg('forgotMsg', 'ถ้ามีบัญชีนี้ เราได้ส่งลิงก์ไปที่อีเมลแล้ว', true);
  });

  // ---------- A5 New password (opened from the reset email) ----------
  $('newPassForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, p1 = f.password.value, p2 = f.password2.value;
    if (p1.length < 8) return setMsg('newPassErr', MSG.weak_password);
    if (p1 !== p2) return setMsg('newPassErr', 'รหัสผ่านทั้งสองช่องไม่ตรงกัน');
    busy(f, true);
    const r = await Backend.updatePassword(p1);
    busy(f, false);
    if (r.error) return setMsg('newPassErr', MSG[r.error] || MSG.unknown);
    f.reset();
    toast('ตั้งรหัสผ่านใหม่แล้ว');
    enterApp(await Backend.currentUser());
  });

  // ---------- C3 First login ----------
  $('welcomeImport').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    const data = await readBackupFile(file);
    if (!data) return;
    const label = $('welcomeImport').parentElement;
    $('welcome').querySelectorAll('button').forEach((b) => (b.disabled = true));
    label.classList.add('disabled');
    try {
      const n = await importBackup(data, 'merge');
      await DB.setSetting('welcomeDone', true);
      openApp();
      toast(`นำเข้า ${n} รายการแล้ว`);
    } catch (err) {
      setMsg('welcomeErr', `${saveErrMsg(err)} (นำเข้าซ้ำได้ ไม่เกิดข้อมูลซ้ำ)`);
    } finally {
      $('welcome').querySelectorAll('button').forEach((b) => (b.disabled = false));
      label.classList.remove('disabled');
    }
  });
  $('welcomeSkip').addEventListener('click', async () => {
    try {
      await DB.setSetting('welcomeDone', true);
      openApp();
    } catch (err) {
      setMsg('welcomeErr', saveErrMsg(err));
    }
  });

  // ---------- Log out (Settings) ----------
  $('logoutBtn').addEventListener('click', async () => {
    await Backend.signOut();
    user = null;
    DB.reset();
    show('loginForm');
  });

  // ---------- start ----------
  let recovering = false;
  Backend.onAuthChange((event, u) => {
    if (event === 'PASSWORD_RECOVERY') { recovering = true; show('newPassForm'); }
    else if (event === 'SIGNED_IN' && u && !user && started && !recovering) enterApp(u); // e.g. after tapping the confirm link
  });
  (async () => {
    const u = await Backend.currentUser();
    started = true;
    if (recovering) return;
    if (u) enterApp(u); else show('loginForm');
  })();

  return { get user() { return user; } };
})();
