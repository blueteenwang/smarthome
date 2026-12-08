import {furnitureDimensions,scaleForFurnitureDimension,stepFurnitureDimension,axisScaleForDimension} from './furniture-size.mjs';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function furnitureSizeMarkup(state){
  if(!state)return '<p>暂时无法读取尺寸，请重新选择家具。</p>';
  const d=furnitureDimensions(state),names={width:'宽',depth:'深',height:'高'};
  return `<fieldset class="h3-furniture-size"><legend>模型尺寸</legend><div class="h3-size-dimensions">${Object.entries(names).map(([key,name])=>`<label>${name}（米）<input type="number" data-furniture-dimension="${key}" required step="any" min="${(d[key]*.1/(state.axisScale?.[{width:'x',depth:'z',height:'y'}[key]]||1)).toFixed(4)}" max="${(d[key]*10/(state.axisScale?.[{width:'x',depth:'z',height:'y'}[key]]||1)).toFixed(4)}" value="${d[key].toFixed(2)}"></label>`).join('')}</div><label class="h3-check"><input type="checkbox" data-size-lock ${state.locked?'checked':''}>锁定比例</label>${state.device?'':`<label>整体大小<input type="range" data-furniture-scale aria-label="家具整体大小" min=".3" max="2" step=".01" value="${esc(d.scale)}"></label><div class="h3-size-steps"><button type="button" data-furniture-size-step="-.1">缩小 10 厘米</button><button type="button" data-furniture-size-step=".1">放大 10 厘米</button></div>`}<p data-furniture-size-status role="status">宽、深、高可分别调整；只改变示意模型。</p></fieldset>`;
}
export function bindFurnitureSize({body,getState,prepare,apply,applyAxes,onLockChange}){
  const status=body.querySelector('[data-furniture-size-status]'),slider=body.querySelector('[data-furniture-scale]');
  const lock=body.querySelector('[data-size-lock]');if(lock)lock.onchange=()=>onLockChange?.(lock.checked);
  const report=(message,error=false)=>{if(status){status.textContent=message;status.dataset.error=String(error)}};
  const lastValues=new Map();
  const synchronize=()=>{
    const state=getState();if(!state)return;
    const dimensions=furnitureDimensions(state),axes={width:'x',depth:'z',height:'y'};
    for(const input of body.querySelectorAll('[data-furniture-dimension]')){
      const key=input.dataset.furnitureDimension,factor=state.axisScale?.[axes[key]]||1;
      input.value=dimensions[key].toFixed(2);
      input.min=(dimensions[key]*.1/factor).toFixed(4);input.max=(dimensions[key]*10/factor).toFixed(4);
      lastValues.set(input,input.value);
    }
    if(slider)slider.value=String(dimensions.scale);
    report('尺寸已调整；宽、深、高可继续分别修改。');
  };
  const attempt=operation=>{
    try{if(prepare()===false)return false;const result=operation(getState());if((typeof result==='object'?applyAxes(result):apply(result))===false){report('无法放大到该尺寸：请检查空间边界、层高或其他家具。',true);return false;}synchronize();return true;}
    catch(error){report(error.message,true);return false;}
  };
  body.querySelectorAll('[data-furniture-dimension]').forEach(input=>{
    lastValues.set(input,input.value);
    const commit=()=>{if(input.value===lastValues.get(input))return;const accepted=attempt(state=>{
      const dimension=input.dataset.furnitureDimension,target=input.value.trim()===''?NaN:Number(input.value);
      const locked=body.querySelector('[data-size-lock]')?.checked===true;
      if(!applyAxes||locked&&!state.device)return scaleForFurnitureDimension({...state,dimension,target});
      if(!locked)return axisScaleForDimension({...state,dimension,target});
      const d=furnitureDimensions(state),ratio=target/d[dimension];
      return ['width','depth','height'].reduce((axisScale,key)=>axisScaleForDimension({...state,axisScale,dimension:key,target:d[key]*ratio}),state.axisScale);
    });if(accepted)lastValues.set(input,input.value);};
    input.onchange=commit;input.onblur=commit;
    input.onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();event.stopPropagation();commit();}};
  });
  body.querySelectorAll('[data-furniture-size-step]').forEach(button=>button.onclick=()=>{
    attempt(state=>stepFurnitureDimension({...state,dimension:'width',delta:Number(button.dataset.furnitureSizeStep)}));
  });
  if(slider){
    slider.oninput=()=>{
      const state=getState();if(!state)return;const d=furnitureDimensions(state),ratio=Number(slider.value)/d.scale;
      body.querySelectorAll('[data-furniture-dimension]').forEach(input=>{input.value=(d[input.dataset.furnitureDimension]*ratio).toFixed(2)});
      report('松开后调整大小，位置和方向保持。');
    };
    slider.onchange=()=>attempt(()=>Number(slider.value));
  }
}
