// JobLevel: Supabase qosulmasi (butun sehifeler ucun ortaq).
// Evvelce config.js ve Supabase kitabxanasi yuklenmelidir.
(function () {
  const cfg = window.BL_CONFIG || {};
  const configured = Boolean(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY);
  const libLoaded = Boolean(window.supabase && window.supabase.createClient);
  const client = configured && libLoaded
    ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY)
    : null;

  // Tercume (i18n.js yuklenibse), yoxsa ingilisce
  const tr = (key, fallback) => (window.I18N ? window.I18N.t(key) : fallback);

  function notReadyMessage() {
    if (!configured) return tr('err.notConfigured', "Backend is not connected yet: add your Supabase URL and anon key to config.js.");
    if (!libLoaded) return tr('err.libFail', "Could not load the Supabase library. Check your internet connection.");
    return "";
  }

  // Bu faylin yaninda olan sehifenin tam unvani (email linkleri ucun)
  function pageUrl(file) {
    return new URL(file, window.location.href).href;
  }

  // Supabase xeta mesajlarini musteri ucun aydin edir
  function friendlyError(err) {
    const m = (err && err.message) || String(err);
    if (/invalid login credentials/i.test(m)) return tr('err.badLogin', "Incorrect email or password.");
    if (/email not confirmed/i.test(m)) return tr('err.notConfirmed', "Please confirm your email first. Check your inbox.");
    if (/already registered|already exists/i.test(m)) return tr('err.exists', "An account with this email already exists. Try logging in.");
    if (/rate limit|too many/i.test(m)) return tr('err.rate', "Too many attempts. Please wait a minute and try again.");
    if (/failed to fetch|network/i.test(m)) return tr('err.network', "Network error. Check your connection and try again.");
    return m;
  }

  window.BL = { client, ready: Boolean(client), notReadyMessage, pageUrl, friendlyError };
})();
