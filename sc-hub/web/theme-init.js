// Resolve the last applied ship theme before first paint. Automatic matching
// remains the default; manual selections only override the current ship.
const shipTheme = (() => {
  const params = new URLSearchParams(location.search);
  const preview = params.get('theme');
  const demo = params.get('demo') === '1';
  const valid = value => value === 'kruger' || value === 'anvil' || value === 'crusader' || value === 'mirai' || value === 'misc' || value === 'argo' || value === 'aegis' || value === 'drake' || value === 'gatac' || value === 'origin' || value === 'rsi-mk2';
  const key = 'ship-theme-v2-' + (demo ? 'demo' : 'live') + '-' + (preview || 'auto');
  const root = document.documentElement;
  const initial = valid(preview) ? preview : root.dataset.theme;
  const initialFallback = !demo && !valid(preview) &&
    document.querySelector('meta[name="sc-theme-fallback"]')?.content === '1';
  let state = null;
  try {
    const stored = JSON.parse(localStorage.getItem(key));
    if (valid(stored?.theme)) {
      const manual = stored.manual ?? true;
      const autoTheme = manual && valid(stored.autoTheme) ? stored.autoTheme : initial;
      state = {
        theme: manual ? stored.theme : initial,
        manual,
        shipClass: typeof stored.shipClass === 'string' ? stored.shipClass : '',
        autoTheme,
      };
    }
  } catch {}
  function persist() {
    try {
      if (state) localStorage.setItem(key, JSON.stringify(state));
      else localStorage.removeItem(key);
      return true;
    } catch {
      return false;
    }
  }
  if (!state) {
    state = { theme: initial, manual: false, shipClass: '', autoTheme: initial };
  }
  persist();
  root.dataset.theme = state.theme;
  // Cover the uninitialized dashboard while the demo loads Three.js.
  if (demo && ['argo', 'misc', 'mirai', 'crusader', 'anvil', 'kruger'].includes(state.theme) && params.get('boot') === '1' &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const cover = state.theme + '-starting';
    root.classList.add(cover);
    document.addEventListener('DOMContentLoaded', () => root.classList.remove(cover), { once: true });
  }
  return {
    initial,
    initialFallback,
    get saved() { return state; },
    save(value) {
      if (value && valid(value.theme)) {
        state = {
          theme: value.theme,
          manual: true,
          shipClass: value.shipClass || '',
          autoTheme: valid(state?.autoTheme) ? state.autoTheme : initial,
        };
      } else if (state) {
        state = {
          theme: valid(state.autoTheme) ? state.autoTheme : initial,
          manual: false,
          shipClass: state.shipClass || '',
          autoTheme: valid(state.autoTheme) ? state.autoTheme : initial,
        };
      }
      return persist();
    },
    remember(theme, shipClass = '') {
      if (!valid(theme)) return false;
      state = { theme, manual: false, shipClass, autoTheme: theme };
      return persist();
    },
  };
})();

// Resolve the optional SDR wide-gamut enhancement before first paint. The hub
// injects the saved control-pane setting; ?gamut=wide/srgb overrides previews.
(() => {
  const params = new URLSearchParams(location.search);
  const override = params.get('gamut');
  const root = document.documentElement;
  const configured = document.querySelector('meta[name="sc-sdr-wide-gamut"]')?.content === '1';
  let enabled = configured;
  if (override === 'wide') enabled = true;
  else if (override === 'srgb' || override === 'standard' || override === 'off') enabled = false;
  root.dataset.sdrGamut = enabled ? 'wide' : 'srgb';
  if (typeof matchMedia === 'function') {
    root.dataset.colorGamut = matchMedia('(color-gamut: p3)').matches ? 'p3' : 'srgb';
  }
})();
