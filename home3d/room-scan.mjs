// An optional local scan asset. It never writes the household layout or HA.
export class RoomScanView {
  constructor(experience) {
    this.rx=experience; this.sequence=0; this.active=false;
    this.host=document.createElement('section'); this.host.className='rx-scan'; this.host.hidden=true;
    this.host.innerHTML='<header class="rx-scan-heading"><h2>扫描模型</h2><p>查看本机导入的静态实景模型，与摄像头实时画面分开。</p><div><button type="button" data-scan-camera>返回摄像头</button><button type="button" data-scan-plan>返回户型</button></div></header><div class="rx-scan-tools"><span data-scan-status role="status"></span><button type="button" data-scan-retry hidden>重试载入</button><button type="button" data-scan-fit hidden>查看全景</button><button type="button" data-scan-import>导入模型</button></div><div class="rx-scan-stage" hidden aria-label="实景扫描模型"></div><p class="rx-source" data-scan-note>扫描时的静态实景 · 设备状态以 HA 为准。设备可通过设备清单操作。</p>';
    experience.q('.rx-visual').prepend(this.host);
    this.controls=new Map([['[data-scan-import]',this.host.querySelector('[data-scan-import]')]]);
    this.q=s=>this.controls.get(s)||this.host.querySelector(s);
    this.q('[data-scan-import]').onclick=()=>this.openImport();
    this.q('[data-scan-camera]').onclick=()=>{if(this.active&&this.rx.mode==='scan')this.rx.setMode('live');};
    this.q('[data-scan-plan]').onclick=()=>{if(this.active&&this.rx.mode==='scan')this.rx.setMode('3d');};
    this.q('[data-scan-retry]').onclick=()=>{this.release();this.show(this.rx.roomId);};
    this.q('[data-scan-fit]').onclick=()=>this.viewer?.fit();
  }
  path(roomId=this.roomId){return '/api/home3d/rooms/'+encodeURIComponent(roomId)+'/scan';}
  async read(roomId){return this.rx.app.api(this.path(roomId));}
  release(){this.sequence++;this.controller?.abort();this.viewer?.dispose();this.viewer=null;this.loaded=null;this.loading=false;}
  async show(roomId){
    if(!this.rx.active||this.rx.mode!=='scan'||document.hidden)return;
    if(this.roomId!==roomId){this.release();this.roomId=roomId;this.asset=null;}
    this.host.hidden=false;this.active=true;if(this.loading)return;
    if(this.viewer&&this.loaded){this.viewer.setActive(!document.hidden);return;}
    this.q('[data-scan-retry]').hidden=true;this.loading=true;const sequence=++this.sequence;this.q('[data-scan-status]').textContent='正在读取实景模型…';
    this.q('[data-scan-fit]').disabled=true;this.q('[data-scan-fit]').hidden=true;this.q('.rx-scan-stage').hidden=true;
    try{
      const state=await this.read(roomId);if(sequence!==this.sequence||!this.active)return;
      this.asset=state.asset;
      if(!this.asset){this.q('[data-scan-status]').textContent=state.stale?'空间来源已改变，请核对后重新导入此房间的扫描模型。':'还没有实景模型。导入扫描工具导出的 GLB 文件即可查看。';return;}
      const {ScanScene}=await import('./scan-scene.mjs');if(sequence!==this.sequence||!this.active)return;
      // Size a real model against its visible viewport before its first fit.
      // Empty/failed reads never expose this stage.
      this.q('.rx-scan-stage').hidden=false;
      this.viewer?.dispose();const viewer=new ScanScene(this.q('.rx-scan-stage'));this.viewer=viewer;
      await viewer.load(this.asset.url);
      if(sequence!==this.sequence||!this.active){viewer.dispose();return;}
      this.loaded=this.asset.id;viewer.setActive(!document.hidden);
      const capture=Boolean(viewer.capture);
      this.q('[data-scan-fit]').textContent=capture?'返回拍摄视角':'查看全景';
      this.q('[data-scan-note]').textContent=capture?'单张照片估计的可见表面 · 仅支持小幅视差，遮挡与背面未还原。静态画面，设备状态以 HA 为准。':'扫描时的静态实景 · 设备状态以 HA 为准。设备可通过设备清单操作。';
      this.q('[data-scan-status]').textContent='实景模型 · '+(this.asset.bytes<1048576?Math.max(1,Math.round(this.asset.bytes/1024))+' KB':(this.asset.bytes/1048576).toFixed(1)+' MB');
      this.q('[data-scan-fit]').disabled=false;this.q('[data-scan-fit]').hidden=false;this.q('.rx-scan-stage').hidden=false;
    }catch(error){if(sequence!==this.sequence)return;this.q('[data-scan-status]').textContent=(error.name==='AbortError'?'读取已取消或超时，可重试载入。':error.message)||'模型无法载入，请重试。';this.q('[data-scan-retry]').hidden=false;this.q('.rx-scan-stage').hidden=true;this.q('[data-scan-fit]').hidden=true;}finally{if(sequence===this.sequence)this.loading=false;}
  }
  setActive(active){const changed=this.active!==Boolean(active);this.active=Boolean(active);this.host.hidden=!active;this.viewer?.setActive(active&&!document.hidden);if(!active){this.release();}else if(changed&&this.rx.roomId&&!this.loading){this.show(this.rx.roomId);}}
  mountImport(){
    if(this.dialog)return;
    this.dialog=document.createElement('dialog');this.dialog.className='hs-dialog hs-dialog-compact';this.dialog.setAttribute('aria-labelledby','scanImportTitle');
    this.dialog.innerHTML='<header class="hs-dialog-header"><h2 id="scanImportTitle">导入实景模型</h2><button type="button" class="hs-close" data-dialog-close aria-label="关闭导入">×</button></header><div class="hs-dialog-body" data-dialog-body><p>选择扫描或重建工具导出的 GLB 模型（不超过 25 MB，材质需包含在文件内）。文件只保存到本机，不调用模型。</p><form id="scanImportForm"><label>模型文件<input type="file" name="file" accept=".glb,model/gltf-binary" required></label><p data-scan-replace></p><p class="muted">照片和视频不能在此直接生成模型。导入不会改变户型、设备位置或授权。</p></form><p data-dialog-error role="alert" tabindex="-1" hidden></p></div><footer class="hs-dialog-footer"><button type="button" class="hs-secondary" data-dialog-close>取消</button><button type="submit" class="hs-primary" form="scanImportForm">导入并查看</button></footer>';
    this.rx.app.root.append(this.dialog);
    this.dialog.querySelector('form').onsubmit=e=>{e.preventDefault();this.upload();};
  }
  async openImport(){
    if(!this.roomId)return;
    if(this.rx.app.dirty){this.rx.q('[data-rx-error]').textContent='请先保存布局，再导入实景模型。';return;}
    this.mountImport();this.importRoom=this.roomId;this.requestId=null;this.uncertain=false;
    this.dialog.querySelector('form').reset();HomeUI.open(this.dialog,this.q('[data-scan-import]'));HomeUI.busy(this.dialog,true);
    try{const state=await this.read(this.importRoom);this.expected=state.asset?.id||'none';this.dialog.querySelector('[data-scan-replace]').textContent=state.asset?'将替换此房间当前显示的实景模型，原模型文件保留在本机。':'仅为当前房间添加实景模型。';}
    catch(error){this.expected=null;HomeUI.error(this.dialog,error.message);}
    finally{HomeUI.busy(this.dialog,false);}
  }
  async upload(){
    if(this.uncertain){HomeUI.error(this.dialog,'上次导入结果未确认，请关闭后重新打开核对当前模型。');return;}
    const file=this.dialog.querySelector('[name="file"]').files[0];
    if(!file||file.size>25*1048576||!file.name.toLowerCase().endsWith('.glb')){HomeUI.error(this.dialog,'请选择不超过 25 MB 的 GLB 文件');return;}
    if(!this.expected){HomeUI.error(this.dialog,'请关闭并重新打开，读取当前模型后再导入。');return;}
    const room=this.importRoom;this.requestId=crypto.randomUUID();HomeUI.busy(this.dialog,true);const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),60000);
    try{
      const response=await fetch(this.path(room),{method:'PUT',headers:{'Content-Type':'model/gltf-binary','If-Match':this.expected,'X-Request-Id':this.requestId},body:file,signal:controller.signal});
      const result=await response.json();if(!response.ok)throw Error(result.error||'模型未导入');
      if(result.asset?.requestId!==this.requestId)throw Error('未收到导入确认');
      this.finishImport(room);
    }catch(error){
      try{const state=await this.read(room);if(state.asset?.requestId===this.requestId){this.finishImport(room);return;}this.expected=null;}
      catch{this.uncertain=true;}
      HomeUI.error(this.dialog,error.message+'；请关闭后重新打开核对，原布局不变。');
    }finally{clearTimeout(timer);HomeUI.busy(this.dialog,false);}
  }
  finishImport(room){HomeUI.busy(this.dialog,false);HomeUI.close(this.dialog,{force:true});if(this.roomId===room&&this.active){this.release();this.show(room);}this.rx.app.status('实景模型已保存；户型和设备位置保持不变。');}
}
