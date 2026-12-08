// Task-only controls; no layout persistence or device operations.
export function mountRoomDrawingTools({root,onFinish,onBack,onCancel}) {
  const panel=document.createElement('div');
  panel.className='h3-drawing-tools';
  panel.setAttribute('role','group');
  panel.setAttribute('aria-label','描绘空间');
  panel.hidden=true;
  panel.innerHTML='<span data-drawing-count role="status"></span><button type="button" data-drawing-finish>完成轮廓</button><button type="button" data-drawing-back>退回一点</button><button type="button" data-drawing-cancel>取消</button>';
  root.append(panel);
  const count=panel.querySelector('[data-drawing-count]');
  const finish=panel.querySelector('[data-drawing-finish]');
  const back=panel.querySelector('[data-drawing-back]');
  const cancel=panel.querySelector('[data-drawing-cancel]');
  let active=false,disposed=false;
  finish.onclick=()=>{if(active&&!finish.disabled)onFinish();};
  back.onclick=()=>{if(active&&!back.disabled)onBack();};
  cancel.onclick=()=>{if(active)onCancel();};
  const stop=event=>event.stopPropagation();
  for(const type of ['pointerdown','pointerup','pointercancel','click'])panel.addEventListener(type,stop);
  const key=event=>{
    event.stopPropagation();
    if(!active)return;
    if(event.key==='Escape'){event.preventDefault();onCancel();}
    else if(event.key==='Backspace'||(event.ctrlKey||event.metaKey)&&event.key?.toLowerCase()==='z'){
      event.preventDefault();if(!event.shiftKey&&!back.disabled)onBack();
    }
  };
  panel.addEventListener('keydown',key);
  return {
    update({drawing,busy=false}) {
      if(disposed)return;
      active=Boolean(drawing);panel.hidden=!active;
      const length=drawing?.points?.length||0;
      count.textContent=length+' 个角点';
      finish.disabled=!active||busy||length<3;
      back.disabled=!active||busy||length===0;
    },
    dispose() {
      disposed=true;active=false;
      for(const type of ['pointerdown','pointerup','pointercancel','click'])panel.removeEventListener(type,stop);
      panel.removeEventListener('keydown',key);panel.remove();
    },
  };
}
