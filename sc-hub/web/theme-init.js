// Run before styles paint. Keep previews separate from the live console.
const shipTheme = (() => {
  const params = new URLSearchParams(location.search);
  const preview = params.get('theme');
  const key = 'sc-hub.theme.' + (params.get('demo') === '1' ? 'demo' : 'live') + '.' + (preview || 'auto');
  const valid = theme => theme === 'origin' || theme === 'rsi-mk2';
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
  if (!valid(saved?.theme)) saved = null;
  const root = document.documentElement;
  const initial = valid(preview) ? preview : root.dataset.theme;
  root.dataset.theme = saved?.theme || initial;
  return {
    initial,
    get saved() { return saved; },
    save(value) {
      saved = value;
      try {
        if (value) localStorage.setItem(key, JSON.stringify(value));
        else localStorage.removeItem(key);
      } catch { return false; }
      return true;
    },
  };
})();
