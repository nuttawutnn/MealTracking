// Cloud backend (Release 2): Supabase for accounts. The app calls only `Backend`,
// so tests can swap in a fake (window.FakeBackend) without touching the screens.
const SUPABASE_URL = 'https://qqpdbectlnwkwwrhjzlc.supabase.co';
// Public "publishable" key: safe in the page; the database rules protect the data.
const SUPABASE_KEY = 'sb_publishable_VsNyfyjihPGr6Fq737SL3Q_BDq-Mcfp';

// Error codes the screens understand.
// name_taken, email_taken, full, bad_login, not_confirmed, weak_password, offline, unknown
const Backend = window.FakeBackend || (() => {
  const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
  });
  const siteUrl = () => location.origin + location.pathname;

  function code(err) {
    if (!err) return null;
    if (!navigator.onLine || /fetch|network/i.test(err.message || '')) return 'offline';
    const m = `${err.code || ''} ${err.message || ''}`;
    if (/email_not_confirmed|not confirmed/i.test(m)) return 'not_confirmed';
    if (/invalid_credentials|Invalid login/i.test(m)) return 'bad_login';
    if (/weak_password|at least/i.test(m)) return 'weak_password';
    if (/user_already_exists|already registered/i.test(m)) return 'email_taken';
    if (/USER_LIMIT/i.test(m)) return 'full';
    if (/duplicate|unique|Database error saving new user/i.test(m)) return 'name_taken';
    return 'unknown';
  }
  const userOf = (u) => (u ? { id: u.id, email: u.email, name: (u.user_metadata && u.user_metadata.display_name) || '' } : null);

  return {
    async currentUser() {
      const { data } = await sb.auth.getSession();
      return userOf(data.session && data.session.user);
    },
    // cb(event, user): event is 'SIGNED_IN', 'SIGNED_OUT' or 'PASSWORD_RECOVERY'
    onAuthChange(cb) {
      sb.auth.onAuthStateChange((event, session) => cb(event, userOf(session && session.user)));
    },
    async checkSignup(name, email) {
      const { data, error } = await sb.rpc('check_signup', { p_name: name, p_email: email });
      if (error) return { error: code(error) };
      return { nameTaken: !!data.name_taken, emailTaken: !!data.email_taken, full: !!data.full };
    },
    async signUp(name, email, password) {
      const { data, error } = await sb.auth.signUp({ email, password, options: { data: { display_name: name }, emailRedirectTo: siteUrl() } });
      if (error) return { error: code(error) };
      // Supabase hides an existing email by returning a user with no identities.
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) return { error: 'email_taken' };
      return { ok: true };
    },
    async signIn(login, password) {
      let res;
      if (login.includes('@')) {
        res = await sb.auth.signInWithPassword({ email: login.trim(), password });
      } else {
        // A display name is turned into its account on the server, so emails stay private.
        const { data, error } = await sb.functions.invoke('login-by-name', { body: { name: login.trim(), password } });
        if (error || !data || data.error) return { error: (data && data.error) || code(error) };
        res = await sb.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
      }
      if (res.error) return { error: code(res.error) };
      return { user: userOf(res.data.user) };
    },
    async resendConfirm(email) {
      const { error } = await sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: siteUrl() } });
      return error ? { error: code(error) } : { ok: true };
    },
    async sendReset(email) {
      const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: siteUrl() });
      // Same answer whether or not the email exists; only a network problem is reported.
      return error && code(error) === 'offline' ? { error: 'offline' } : { ok: true };
    },
    async updatePassword(password) {
      const { error } = await sb.auth.updateUser({ password });
      return error ? { error: code(error) } : { ok: true };
    },
    async signOut() {
      await sb.auth.signOut();
    },
  };
})();
