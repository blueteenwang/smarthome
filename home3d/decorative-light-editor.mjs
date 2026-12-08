import {DecorativeLightPreview} from './decorative-light-preview.mjs';
import {createBindingPicker} from './binding-picker.mjs';
import {getCabinetLightPreset,generateShelfLights} from './furniture-light-presets.mjs';
import {lightBindingChoices,lightBindingCandidate} from './light-circuit.mjs';
import {layoutUuid} from './layout-id.mjs';
const clone=value=>structuredClone(value);
const styles=[['strip','线性灯带'],['panel','面板灯'],['spot','小射灯']];
const fields=[['x','左右位置',-20,20,.01],['y','离家具底部高度',0,6,.01],['z','前后位置',-20,20,.01],['width','宽度',.003,12,.001],['height','高度',.003,6,.001],['depth','深度',.003,6,.001],['rotation','水平转角',-180,180,1],['tilt','俯仰角',-180,180,1]];
const placementKeys=['x','y','z','rotation','tilt','width','height','depth'];
const extents=light=>{const yaw=(light.rotation||0)*Math.PI/180,tilt=(light.tilt||0)*Math.PI/180,w=light.width/2,h=light.height/2,d=light.depth/2,z=Math.abs(Math.sin(tilt))*h+Math.abs(Math.cos(tilt))*d;return{x:Math.abs(Math.cos(yaw))*w+Math.abs(Math.sin(yaw))*z,y:Math.abs(Math.cos(tilt))*h+Math.abs(Math.sin(tilt))*d,z:Math.abs(Math.sin(yaw))*w+Math.abs(Math.cos(yaw))*z};};
const clearOfLights=(light,existing)=>{const a=extents(light);return existing.every(other=>{const b=extents(other);return ['x','y','z'].some(axis=>Math.abs(light[axis]-other[axis])>=a[axis]+b[axis]+.001);});};
export function nextDecorativeLightPlacement(item,base,existing=[]){
 if(!placementKeys.every(key=>Number.isFinite(base[key]))||base.y<0||['width','height','depth'].some(key=>base[key]<=0))throw Error('默认灯具位置或尺寸无效，请先调整家具。');
 const preset=getCabinetLightPreset(item);if(preset){for(const slot of preset.slots){const candidate={...base,...(preset.color?{color:preset.color}:{}),...Object.fromEntries(placementKeys.map(key=>[key,slot[key]]))};if(clearOfLights(candidate,existing))return candidate;}throw Error('层板灯位已被占用，请先调整或删除现有灯具。');}
 // Scene supplies mid-height (capped at .5m). This conservative envelope never
 // expands the original front/back position or exceeds the known minimum host top.
 const half=extents(base).y,minY=half,maxY=Math.min(6-half,base.y*2-half),step=Math.max(.04,half*2+.02),candidates=[base.y];for(let i=1;i<=32;i++)candidates.push(base.y+i*step,base.y-i*step);
 for(const y of candidates)if(y>=minY&&y<=maxY){const candidate={...base,y};if(clearOfLights(candidate,existing))return candidate;}
 throw Error('没有安全的默认空位，请先调整现有灯具位置或尺寸后再新增。');
}
/** Furniture-owned light editing uses the existing task, draft and save paths.
 * No preview state or input here can issue a device command. */
export class DecorativeLightEditor{
 constructor({getLayout,getCatalog,getItem,getDefaultLight,isActive,onApply,onStatus,Model=globalThis.HomeLayout,makeId=()=>layoutUuid(globalThis.crypto).replaceAll('-','')}={}){Object.assign(this,{getLayout,getCatalog,getItem,getDefaultLight,isActive,onApply,onStatus,Model,makeId});}
 open(id,trigger){
  if(this.dialog){this.dialog.focus();return false;}if(this.isActive?.()===false)return false;
  const layout=this.getLayout(),split=id.indexOf('::'),room=layout.rooms.find(r=>r.id===id.slice(0,split)),key=id.slice(split+2),item=room?.decor?.items?.find(i=>i.id===key)||this.getItem?.(id)||{id:key};
  if(!room||split<0){this.onStatus?.('请先选择一个已添加的家具，再编辑装饰灯。',true);return false;}
  this.id=id;this.base=JSON.stringify(layout);this.item=clone(item);this.lights=clone(item.decorativeLights||[]);this.builtIn=item.builtInLightsEnabled!==false;this.index=0;this.feedback='';this.preciseOpen=false;this.builtinSource=item.lightEntityId||'';
  this.batchSource='__keep__';
  const doc=trigger?.ownerDocument||document,ui=globalThis.HomeUI;
  const el=(tag,text,cls)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};this.el=el;
  const dialog=this.dialog=el('dialog',undefined,'hs-dialog hs-task-dialog hs-dialog-wide h3-decorative-light-editor');dialog.dataset.guardChanges='true';dialog.setAttribute('aria-label','编辑装饰灯');
  const style=el('style');style.textContent='.h3-decorative-light-editor{width:min(680px,calc(100vw - 24px));box-sizing:border-box}.h3-decorative-light-editor input,.h3-decorative-light-editor select,.h3-decorative-light-editor button{min-height:44px;min-width:0;max-width:100%}.h3-decorative-light-editor label{display:grid;gap:6px;margin:10px 0;overflow-wrap:anywhere}.h3-decorative-light-editor .dl-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 14px}.h3-decorative-light-editor .dl-tools{display:flex;gap:8px;flex-wrap:wrap}.h3-decorative-light-editor .dl-check{display:flex;align-items:center}.h3-decorative-light-editor .dl-check input{min-height:22px;width:22px}.h3-decorative-light-editor .hs-dialog-footer{flex-wrap:wrap}@media(max-width:420px){.h3-decorative-light-editor .dl-pair{grid-template-columns:1fr}}';dialog.append(style);
  const header=el('header',undefined,'hs-dialog-header');header.append(el('h2','编辑装饰灯'));const close=el('button','×');close.type='button';close.setAttribute('aria-label','取消装饰灯编辑');close.onclick=()=>ui.close(dialog);header.append(close);dialog.append(header);
  const body=this.body=el('div',undefined,'hs-dialog-body');body.setAttribute('data-dialog-body','');dialog.append(body);
  const footer=el('footer',undefined,'hs-dialog-footer'),cancel=el('button','取消'),apply=el('button','应用到布局草稿','primary');cancel.type=apply.type='button';cancel.onclick=()=>ui.close(dialog);apply.dataset.decorativeApply='';apply.onclick=()=>this.apply();footer.append(cancel,apply);dialog.append(footer);
  dialog.addEventListener('close',()=>{this.preview?.dispose();this.preview=null;if(this.dialog===dialog)this.dialog=null;dialog.remove();});doc.body.append(dialog);this.paint();ui.open(dialog,trigger);return true;
 }
 bindingPicker({label,currentId,prefixOptions,attributes,onChange}){return createBindingPicker({document:this.dialog.ownerDocument,label,currentId,prefixOptions,attributes,onChange,getContext:()=>({catalog:this.getCatalog()||{},layout:this.getLayout(),roomId:this.id.slice(0,this.id.indexOf('::')),kind:'light',eligible:lightBindingCandidate,currentIds:this.lights.map(l=>l.lightEntityId).filter(Boolean)})});}
 current(){return Boolean(this.dialog?.open)&&this.dialog.ownerDocument.hidden!==true&&this.isActive?.()!==false&&JSON.stringify(this.getLayout())===this.base;}
 dirty(){const changed=this.batchSource!=='__keep__'||this.builtinSource!==(this.item.lightEntityId||'')||this.builtIn!==(this.item.builtInLightsEnabled!==false)||JSON.stringify(this.lights)!==JSON.stringify(this.item.decorativeLights||[]);if(!changed){globalThis.HomeUI.clean?.(this.dialog);return;}const E=this.dialog.ownerDocument.defaultView.Event;this.dialog.dispatchEvent(new E('change',{bubbles:true}));}
 label(text,input){const l=this.el('label',text);l.append(input);return l;}
 select(options,value,key){const n=this.el('select');n.dataset.decorativeField=key;for(const [id,label]of options){const o=this.el('option',label);o.value=id;o.selected=id===value;n.append(o);}return n;}
 collect(){
  const light=this.lights[this.index];if(!light)return;
  for(const n of this.body.querySelectorAll('[data-decorative-field]')){const key=n.dataset.decorativeField;if(!Object.hasOwn(light,key)&&!['name','lightEntityId'].includes(key))continue;light[key]=n.type==='number'?Number(n.value):n.value;}
 }
 paint(){
  this.preview?.dispose();this.preview=null;const el=this.el,b=this.body;b.replaceChildren();b.oninput=event=>{if(event.target?.dataset?.decorativeField){this.collect();this.preview?.update(this.lights,this.lights[this.index]?.id);this.dirty();}};b.append(el('p','灯具跟随家具移动、旋转和缩放。这里只编辑3D外观与回路关联，不会操作真实开关。'));
  if(this.Model.supportsFurnitureLight(this.item)){
   const builtin=el('input');builtin.type='checkbox';builtin.checked=this.builtIn;builtin.dataset.decorativeBuiltin='';builtin.onchange=()=>{this.collect();this.builtIn=builtin.checked;this.dirty();};b.append(this.label('使用模型内置灯光布局',builtin));b.lastChild.className='dl-check';
  }
  const preset=getCabinetLightPreset(this.item);
  if(preset){const generate=el('button',preset.buttonLabel||'按层板添加灯带');generate.type='button';generate.dataset.decorativeGenerate='';generate.onclick=()=>this.generate();b.append(generate);b.append(el('p',`根据此物件的 ${preset.slots.length} 个${preset.slotLabel||'层板槽位'}补齐灯带，不改已有灯。生成后仍可逐条编辑。`));}
  const group=el('fieldset');group.append(el('legend','整组 HA 回路'));
  const batchPicker=this.bindingPicker({label:'生成默认或统一设置',currentId:this.batchSource,prefixOptions:[['__keep__','保持各灯原关联'],['','不关联（仅3D不发光）']],attributes:{'data-decorative-batch-source':''},onChange:value=>{this.collect();this.batchSource=value;groupApply.disabled=value==='__keep__';this.dirty();}});group.append(batchPicker.root);
  const refresh=el('button','刷新回路列表');refresh.type='button';refresh.dataset.decorativeRefreshSources='';refresh.onclick=()=>{this.collect();this.paint();};group.append(refresh);if(this.getCatalog()?.sourceReady===false)group.append(el('p','设备回路正在加载；加载完成后可刷新列表，已编辑的灯具会保留。'));
  const groupApply=el('button','统一本柜整体关联');groupApply.type='button';groupApply.dataset.decorativeBatchApply='';groupApply.disabled=this.batchSource==='__keep__';groupApply.onclick=()=>this.unifySource();group.append(groupApply);group.append(el('p','保持原关联不会更改各灯回路。明确选择整体回路后，应用会同步本柜内置效果与自定义灯；不会开关真实设备。'));b.append(group);
  if(this.feedback){const status=el('p',this.feedback);status.setAttribute('role','status');b.append(status);}
  const precise=el('details');precise.dataset.lightAdvanced='';precise.open=this.preciseOpen;const summary=el('summary','精细调整灯带（可视化位置）');summary.setAttribute('style','min-height:44px;display:flex;align-items:center');precise.append(summary);const advancedBody=el('div');precise.append(advancedBody);b.append(precise);const previewContainer=el('div');previewContainer.dataset.lightPreviewHost='';advancedBody.append(previewContainer);this.previewContainer=previewContainer;
  precise.ontoggle=()=>{this.preciseOpen=precise.open;if(precise.open)this.mountPreview();else{this.preview?.dispose();this.preview=null;}};if(this.preciseOpen)this.mountPreview();
  const options=this.lights.map((v,i)=>[String(i),v.name||'装饰灯 '+(i+1)]),picker=this.select(options,String(this.index),'selection');picker.dataset.decorativeSelection='';delete picker.dataset.decorativeField;picker.disabled=!options.length;picker.onchange=()=>{this.collect();this.index=Number(picker.value);this.paint();};advancedBody.append(this.label('自定义装饰灯（'+this.lights.length+'/16）',picker));
  const tools=el('div',undefined,'dl-tools'),add=el('button','＋ 新增灯'),remove=el('button','删除这盏灯');add.type=remove.type='button';add.dataset.decorativeAdd='';remove.dataset.decorativeRemove='';add.disabled=this.lights.length>=16;remove.disabled=!this.lights.length;
  add.onclick=()=>{try{this.collect();if(this.lights.length>=16)throw Error('每件家具最多添加16个装饰灯');const base={style:'strip',x:0,y:.5,z:.1,rotation:0,tilt:0,width:.6,height:.012,depth:.012,color:'#ffcf91',...this.getDefaultLight?.(this.id)},position=nextDecorativeLightPlacement(this.item,base,this.lights);this.lights.push({...position,id:'dl_'+this.makeId().slice(0,40),name:'装饰灯 '+(this.lights.length+1),...(this.item.lightEntityId?{lightEntityId:this.item.lightEntityId}:{})});this.index=this.lights.length-1;this.paint();this.dirty();}catch(error){this.fail(error.message||String(error));}};remove.onclick=()=>{this.collect();this.lights.splice(this.index,1);this.index=Math.max(0,this.index-1);this.paint();this.dirty();};tools.append(add,remove);advancedBody.append(tools);
  const light=this.lights[this.index];if(!light){advancedBody.append(el('p','尚无自定义灯。可新增灯带、面板灯或小射灯；多个灯可以选择同一个 HA 回路。'));return;}
  const name=el('input');name.value=light.name||'';name.maxLength=60;name.dataset.decorativeField='name';advancedBody.append(this.label('灯具名称',name));
  advancedBody.append(this.label('样式',this.select(styles,light.style,'style')));
  const sourcePicker=this.bindingPicker({label:'HA 灯光回路',currentId:light.lightEntityId||'',prefixOptions:[['','不关联，保持熄灭']],attributes:{'data-decorative-field':'lightEntityId'},onChange:value=>{light.lightEntityId=value;this.dirty();}});advancedBody.append(sourcePicker.root);
  const color=el('input');color.type='color';color.value=light.color||'#ffcf91';color.dataset.decorativeField='color';advancedBody.append(this.label('示意光色',color));advancedBody.append(el('p','开关回路使用示意光色；支持调色的灯跟随设备实际回报。未关联、状态未知或连接中断时熄灭。'));
  const geometry=el('fieldset');geometry.append(el('legend','位置与尺寸'));geometry.append(el('p','位置以家具底部中心为基准，单位为原尺寸米；调整家具比例时灯具同步缩放。角度单位为度。'));const grid=el('div',undefined,'dl-pair');
  for(const [key,label,min,max,step]of fields){const n=el('input');n.type='number';n.required=true;n.min=min;n.max=max;n.step='any';n.value=light[key]??0;n.dataset.decorativeField=key;grid.append(this.label(label,n));}geometry.append(grid);advancedBody.append(geometry);
  b.oninput=event=>{if(event.target?.dataset?.decorativeField){this.collect();this.preview?.update(this.lights,this.lights[this.index]?.id);this.dirty();}};b.onchange=event=>{if(event.target.dataset.decorativeField){this.collect();this.preview?.update(this.lights,this.lights[this.index]?.id);this.dirty();}};
 }
 mountPreview(){if(this.preview||!this.preciseOpen||!this.previewContainer)return;this.preview=new DecorativeLightPreview({container:this.previewContainer,document:this.dialog.ownerDocument,item:this.item,lights:this.lights,selectedId:this.lights[this.index]?.id,onSelect:id=>{this.collect();const index=this.lights.findIndex(light=>light.id===id);if(index>=0){this.index=index;this.paint();}},onChange:(id,point)=>{const light=this.lights.find(l=>l.id===id);if(!light)return;for(const key of ['x','y','z'])if(Number.isFinite(point[key]))light[key]=point[key];if(this.lights[this.index]?.id===id)for(const key of ['x','y','z']){const input=this.body.querySelector('[data-decorative-field="'+key+'"]');if(input)input.value=String(light[key]);}this.dirty();}});}
 applyOverallSource(){if(this.batchSource==='__keep__')return;const source=this.batchSource;if(!this.eligible(source))throw Error('回路暂不可用，原关联已保留，请选择其他回路。');const builtin=this.Model.supportsFurnitureLight(this.item),preset=getCabinetLightPreset(this.item);if(source&&!builtin&&!this.lights.length&&!preset)throw Error('本柜暂无发光结构，请展开精细调整新增灯带后再关联。');if(source&&builtin&&!this.builtIn&&!this.lights.length)throw Error('内置灯光布局已关闭，请启用它或新增自定义灯带。');if(source&&!builtin&&!this.lights.length&&preset)this.lights.push(...generateShelfLights(preset,{makeId:this.makeId,lightEntityId:source,existing:[]}));if(builtin)this.builtinSource=source;for(const light of this.lights)if(source)light.lightEntityId=source;else delete light.lightEntityId;this.batchSource='__keep__';}
 eligible(id){const c=this.getCatalog();return id===''||c?.sourceReady!==false&&c?.stateObservation?.status!=='stale'&&lightBindingChoices(c?.devices||[]).some(row=>row.id===id);}
 generate(){
  if(!this.current())return this.fail('布局或编辑状态已变化，输入已保留；请取消后重新打开。');
  try{this.collect();const preset=getCabinetLightPreset(this.item);if(!preset)throw Error('此柜型没有已确认的层板槽位，可逐盏新增。');const existingSources=[...new Set(this.lights.map(light=>light.lightEntityId||''))],inherited=this.builtinSource||(existingSources.length===1?existingSources[0]:undefined),source=this.batchSource==='__keep__'?inherited:this.batchSource;if(source!==undefined&&!this.eligible(source))throw Error('回路暂不可用，请选择当前可用的灯光回路。');
   const added=generateShelfLights(preset,{makeId:this.makeId,lightEntityId:source,existing:this.lights});if(!added.length){this.feedback=preset.slotLabel?`这些${preset.slotLabel}已配置灯带，没有重复添加。`:'这些层板位置已配置灯带，没有重复添加。';this.paint();return true;}
   this.index=this.lights.length;this.lights.push(...added);if(this.Model.supportsFurnitureLight(this.item))this.builtIn=false;
   this.feedback=`已补齐 ${added.length} 条可编辑灯带，尚未应用到布局。`+(this.Model.supportsFurnitureLight(this.item)?'已关闭内置灯光布局，避免重叠。':'');this.paint();this.dirty();return true;
  }catch(error){return this.fail(error.message||String(error));}
 }
 unifySource(){
  if(!this.current())return this.fail('布局或编辑状态已变化，输入已保留；请取消后重新打开。');
  try{this.collect();if(this.batchSource==='__keep__')return false;this.applyOverallSource();this.feedback='已统一本柜整体关联，尚未应用到布局。';this.paint();this.dirty();return true;
  }catch(error){return this.fail(error.message||String(error));}
 }
 fail(message){if(this.dialog)globalThis.HomeUI.error(this.dialog,message);return false;}
 apply(){
  if(!this.dialog)return false;
  if(!this.current()){globalThis.HomeUI.error(this.dialog,'布局或编辑状态已变化，输入已保留；请取消后重新打开。');return false;}
  try{
   this.collect();if(!this.body.reportValidity?.()&&this.body.querySelector(':invalid'))throw Error('请检查灯具位置、尺寸和必填项。');
   this.applyOverallSource();
   if(this.builtinSource===(this.item.lightEntityId||'')&&this.builtIn===(this.item.builtInLightsEnabled!==false)&&JSON.stringify(this.lights)===JSON.stringify(this.item.decorativeLights||[])){globalThis.HomeUI.clean(this.dialog);globalThis.HomeUI.close(this.dialog,{force:true});return true;}
   const previous=new Map((this.item.decorativeLights||[]).map(l=>[l.id,l.lightEntityId]));
   for(const light of this.lights){if(!light.lightEntityId){delete light.lightEntityId;continue;}if(previous.get(light.id)!==light.lightEntityId&&!this.eligible(light.lightEntityId))throw Error('关联设备已变化，请重新选择灯光回路。');}
   if(this.builtinSource!==(this.item.lightEntityId||'')&&this.builtinSource&&!this.eligible(this.builtinSource))throw Error('关联设备已变化，请重新选择灯光回路。');
   const next=this.Model.setFurniture(this.getLayout(),this.id,{decorativeLights:clone(this.lights),builtInLightsEnabled:this.builtIn,...(this.Model.supportsFurnitureLight(this.item)?{lightEntityId:this.builtinSource||null}:{})});
   if(this.onApply(next,'装饰灯已应用到布局草稿，可撤销；保存后保留。')!==true)throw Error('装饰灯尚未应用，请重试。');
   globalThis.HomeUI.clean(this.dialog);globalThis.HomeUI.close(this.dialog,{force:true});return true;
  }catch(error){globalThis.HomeUI.error(this.dialog,error.message||String(error));return false;}
 }
}
