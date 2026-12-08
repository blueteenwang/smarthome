import {lightEditorSettings} from './lighting.mjs';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const types = {auto:'自动识别',ceiling:'吸顶灯',pendant:'吊灯',downlight:'筒灯 / 射灯',strip:'灯带',wall:'壁灯',desk:'台灯',floor:'落地灯',night:'夜灯',generic:'通用灯光'};

/** Display settings only. This module has no device API or execution dependency. */
export function lightEditorMarkup({device, placement, previewActive = false}) {
  if (!placement || !device?.entity_id?.startsWith('light.')) return '';
  const value = lightEditorSettings(device, placement);
  const range = (key, label, unit, min, max, step) => `<label class="h3-light-range"><span>${label}<output data-light-output="${key}">${esc(value[key])}${unit}</output></span><input type="range" data-light-range="${key}" data-prop="lighting.${key}" min="${min}" max="${max}" step="${step}" value="${esc(value[key])}" aria-label="${label}（${unit}）"></label>`;
  const number = (key, label, max) => `<label>${label}<input type="number" required data-prop="lighting.${key}" min="0" max="${max}" step="1" value="${esc(value[key])}"></label>`;
  return `<section class="h3-light-editor" aria-label="光影效果"><h3>光影效果</h3><p>调整 3D 照射效果，实际开关与亮度仍跟随 HA。照射到墙边会自动裁剪，覆盖本房间后不会继续向外扩大。</p>${range('range','照射半径','米',0.3,8,0.1)}${range('intensity','效果强度','倍',0,2,0.05)}<button type="button" data-light-preview aria-pressed="${previewActive}">${previewActive?'结束光影预览':'预览光影（仅 3D）'}</button><p data-light-status role="status" aria-live="polite">${previewActive?'正在预览 · 仅 3D 显示，不操作设备':device.state==='off'?'实际灯光已关闭；可临时预览效果，不操作设备。':'按设备实际状态显示；预览只影响 3D。'}</p><details data-light-advanced><summary>灯具类型与方向</summary><label>灯具类型<select data-prop="lighting.type">${Object.entries(types).map(([key,label])=>`<option value="${key}" ${value.type===key?'selected':''}>${label}</option>`).join('')}</select></label><div class="h3-fields">${number('direction','照射方向（°）',359)}${number('tilt','倾斜角度（°）',70)}</div><small>方向以所在空间为准，0° 指向空间前方；倾斜为 0° 时垂直向下，方向不会改变圆形光斑，倾斜后可调整照射方向。</small></details><button type="button" data-light-reset class="secondary">恢复默认光影</button></section>`;
}

export function bindLightEditor({root, apply, preview, reset, previewSettings, previewActive = false}) {
  const section = root.querySelector('.h3-light-editor');
  if (!section) return;
  const status = section.querySelector('[data-light-status]');
  const feedback = (message, error = false) => {if (status) {status.textContent = message; status.dataset.error = String(error);}};
  const commit = () => {
    if (apply() === false) feedback('请先修正属性范围，当前输入已保留。', true);
  };
  for (const input of section.querySelectorAll('input[data-prop]')) {
    if (input.type === 'range') input.oninput = () => {
      const output = section.querySelector(`[data-light-output="${input.dataset.lightRange}"]`);
      if (output) output.textContent = input.value + (input.dataset.lightRange === 'range' ? '米' : '倍');
      if(typeof previewSettings==='function'){
        const range=Number(section.querySelector('[data-light-range="range"]').value),intensity=Number(section.querySelector('[data-light-range="intensity"]').value);
        const accepted=previewSettings({range,intensity});
        feedback(accepted?'正在预览照射范围 · 到墙边自动裁剪，释放滑杆后应用设置。':'当前灯光不可预览；若灯已关闭，请先点击“预览光影”。');
      }
    };
    input.onchange = commit;
  }
  const button = section.querySelector('[data-light-preview]');
  button.onclick = () => {
    const current = button.getAttribute ? button.getAttribute('aria-pressed') === 'true' : previewActive;
    if (apply() === false) {feedback('请先修正属性范围，再预览；输入已保留。', true); return;}
    const next = !current;
    if (preview(next) !== true) {feedback('当前灯具不可预览，请确认设备在线并保持选中。', true); return;}
    previewActive = next;
    button.setAttribute('aria-pressed', String(next));
    button.textContent = next ? '结束光影预览' : '预览光影（仅 3D）';
    feedback(next ? '正在预览 · 仅 3D 显示，不操作设备' : '预览已结束，恢复设备实际状态。');
  };
  section.querySelector('[data-light-reset]').onclick = () => {
    if (apply() === false) {feedback('请先修正属性范围，再恢复默认光影。', true); return;}
    reset();
  };
}
