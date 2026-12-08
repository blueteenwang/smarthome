/* One appearance preference across the shell, feature pages and browser tabs. */
(() => {
  const key = 'nova-theme'; // Preserve existing installations' preference.
  const options = new Set(['system', 'arctic', 'graphite', 'emerald', 'amber', 'quantum']);
  const media = matchMedia('(prefers-color-scheme: light)');
  let choice = 'system';
  function read() { try { return localStorage.getItem(key) || 'system'; } catch { return choice; } }
  function apply(value, { persist = true } = {}) {
    choice = options.has(value) ? value : 'system';
    if (persist) { try { localStorage.setItem(key, choice); } catch { /* Private browsing can restrict storage. */ } }
    document.documentElement.dataset.themeChoice = choice;
    document.documentElement.dataset.theme = choice === 'system' ? (media.matches ? 'arctic' : 'graphite') : choice;
    return choice;
  }
  window.HomeAppearance = Object.freeze({ apply, get choice() { return choice; } });
  apply(read(), { persist: false });
  media.addEventListener?.('change', () => { if (choice === 'system') apply(choice, { persist: false }); });
  window.addEventListener('storage', event => { if (event.key === key || event.key === null) apply(read(), { persist: false }); });
})();
