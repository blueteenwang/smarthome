import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {lightEditorMarkup, bindLightEditor} from '../home3d/light-editor.mjs';
const device = {entity_id: 'light.synthetic', state: 'off', available: true, attributes: {friendly_name: '示例灯'}};
const placement = {entityId: device.entity_id, roomId: 'synthetic-room', x: 0, z: 0};
function fixture({valid = true, accepted = true} = {}) {
  let applied = 0, previews = [], reset = 0;
  const status = {textContent: '', dataset: {}}, output = {textContent: ''};
  const button = {textContent: '', setAttribute(key, value) {this[key] = value;}}, resetButton = {};
  const input = {type: 'range', value: '4.2', dataset: {lightRange: 'range'}};
  const section = {querySelector(selector) {return selector === '[data-light-status]' ? status : selector === '[data-light-preview]' ? button : selector === '[data-light-reset]' ? resetButton : output;}, querySelectorAll() {return [input];}};
  const root = {querySelector() {return section;}};
  bindLightEditor({root, apply: () => {applied++; return valid;}, preview: active => {previews.push(active); return accepted;}, reset: () => reset++});
  return {input, output, status, button, resetButton, applied: () => applied, previews, resets: () => reset};
}

test('placed actual lights expose main tuning and local-only OFF preview in existing inspector', () => {
  const html = lightEditorMarkup({device, placement});
  assert.match(html, /<h3>光影效果<\/h3>/); assert.match(html, /data-prop="lighting.range"/);
  assert.match(html, /data-prop="lighting.intensity"/); assert.match(html, /实际灯光已关闭/);
  assert.match(html, /不操作设备/); assert.match(html, /<details data-light-advanced>/);
  assert.doesNotMatch(html, /lighting.beamAngle|checked|\/api\//);
  assert.equal(lightEditorMarkup({device: {...device, entity_id: 'switch.synthetic'}, placement}), '');
  assert.equal(lightEditorMarkup({device}), '');
});

test('range drag changes readable output only and release applies one existing transaction', () => {
  const f = fixture(); f.input.oninput(); assert.equal(f.output.textContent, '4.2米');
  assert.equal(f.applied(), 0); assert.equal(f.previews.length, 0);
  f.input.onchange(); assert.equal(f.applied(), 1); assert.equal(f.previews.length, 0);
});

test('preview is explicit and reversible without changing stored device state', () => {
  const original = JSON.stringify(device), f = fixture();
  f.button.onclick(); assert.deepEqual(f.previews, [true]); assert.equal(f.button['aria-pressed'], 'true');
  assert.match(f.status.textContent, /仅 3D 显示，不操作设备/);
  f.button.onclick(); assert.deepEqual(f.previews, [true, false]); assert.equal(f.button['aria-pressed'], 'false');
  assert.equal(JSON.stringify(device), original);
});

test('invalid values keep input and block preview and reset', () => {
  const f = fixture({valid: false}); f.input.onchange(); f.button.onclick(); f.resetButton.onclick();
  assert.equal(f.input.value, '4.2'); assert.equal(f.previews.length, 0); assert.equal(f.resets(), 0);
  assert.equal(f.status.dataset.error, 'true'); assert.match(f.status.textContent, /修正属性范围/);
});

test('reset is separate from appearance and preview; unsupported preview reports failure', () => {
  const f = fixture({accepted: false}); f.button.onclick(); assert.match(f.status.textContent, /当前灯具不可预览/);
  f.resetButton.onclick(); assert.equal(f.resets(), 1); assert.deepEqual(f.previews, [true]);
  const app = fs.readFileSync('home3d/app.mjs', 'utf8');
  assert.match(app, /reset:\(\)=>\{this\.clearLightPreview\(\);this\.property\('lighting',null\);\}/);
  assert.match(app, /\["number","range"\]\.includes\(input\.type\) \? Number\(input\.value\)/);
  assert.match(app, /if \(!active\) this\.clearLightPreview\(\)/);
  assert.match(app, /if \(document\.hidden\) \{\s*this\.clearLightPreview\(\)/);
  const css = fs.readFileSync('home3d/workspace.css', 'utf8');
  assert.match(css, /max-width:720px.*h3-light-editor \.h3-fields\{grid-template-columns:minmax\(0,1fr\)/);
});
