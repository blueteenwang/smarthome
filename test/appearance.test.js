const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const code = fs.readFileSync(require.resolve('../appearance.js'), 'utf8');
function environment(saved, light = true, blocked = false) {
  const events = {}, mediaEvents = {}, dataset = {};
  const media = { matches: light, addEventListener: (name, fn) => mediaEvents[name] = fn };
  const storage = { value: saved, getItem() { if (blocked) throw Error('restricted'); return this.value; }, setItem(key, value) { if (blocked) throw Error('restricted'); this.value = value; } };
  const window = { addEventListener: (name, fn) => events[name] = fn };
  vm.runInNewContext(code, { window, document: { documentElement: { dataset } }, localStorage: storage, matchMedia: () => media });
  return { window, dataset, storage, media, events, mediaEvents };
}
test('first visit follows OS appearance and later OS changes', () => {
  const e = environment(null);
  assert.equal(e.dataset.theme, 'arctic');
  assert.equal(e.storage.value, null); // Rendering must not overwrite an existing preference.
  e.media.matches = false; e.mediaEvents.change();
  assert.equal(e.dataset.theme, 'graphite');
});
test('saved explicit appearance remains stable when OS changes', () => {
  const e = environment('emerald');
  e.media.matches = false; e.mediaEvents.change();
  assert.equal(e.dataset.theme, 'emerald');
  e.window.HomeAppearance.apply('arctic');
  assert.equal(e.storage.value, 'arctic');
  assert.equal(e.dataset.theme, 'arctic');
});
test('storage failures do not prevent rendering or appearance changes', () => {
  const e = environment(null, false, true);
  assert.equal(e.dataset.theme, 'graphite');
  assert.doesNotThrow(() => e.window.HomeAppearance.apply('arctic'));
  assert.equal(e.dataset.theme, 'arctic');
});
test('cross-tab changes, cleared preferences and invalid saved values recover', () => {
  const e = environment('invalid');
  assert.equal(e.dataset.themeChoice, 'system');
  e.storage.value = 'amber'; e.events.storage({ key: 'nova-theme' });
  assert.equal(e.dataset.theme, 'amber');
  e.storage.value = null; e.events.storage({ key: null });
  assert.equal(e.dataset.themeChoice, 'system');
  assert.equal(e.dataset.theme, 'arctic');
});
