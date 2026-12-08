// Explicit, local-only furnishing proposals. No API calls or device commands.
import {placementForModel,objectFootprint} from './model-placement.mjs';
import {furnishingObject,disposeTree} from './objects.mjs';
import {renderFurniturePlacementPreview} from './furniture-placement-preview.mjs';

export const furnishingPurposes=Object.freeze({living:'客厅 / 餐厅',bedroom:'卧室',study:'书房',kitchen:'厨房',bath:'卫浴',balcony:'阳台'});
const presets=Object.freeze({living:['sofa','coffee_table','tvstand'],bedroom:['bed','nightstand','wardrobe'],study:['desk','chair','bookcase'],kitchen:['fridge','sideboard'],bath:['washer'],balcony:['plant','chair']});
const equivalent=model=>({single_bed:'bed',round_table:'table',coffee:'coffee_table',dining:'table',tvwall:'tvstand',console:'tvstand',sofa_l:'sofa',armchair:'chair'}[model]||model);
const presetKinds={living:['sofa','coffee_table','tvstand','table','plant'],bedroom:['bed','nightstand','wardrobe','plant'],study:['desk','chair','bookcase'],kitchen:['sideboard','fridge'],bath:['washer'],balcony:['chair','plant']};

/** Append measured manual models to a validated copy. Existing content is immutable. */
export function proposeDefaultFurnishing(layout,roomId,purpose) {
  const G=globalThis.HomeLayout;
  if(!G||!Object.hasOwn(presets,purpose))throw Error('请选择空间用途');
  const next=G.validate(layout),room=next.rooms.find(item=>item.id===roomId);
  if(!room)throw Error('请选择有效空间');
  const original=JSON.stringify(layout),known=new Set();
  for(const item of room.decor?.items||[]){const model=G.furnitureModel?.(item)??item.model;if(model)known.add(equivalent(model));}
  for(const item of room.decor?.reconstruction?.items||[])known.add(equivalent(item.kind));
  for(const item of presetKinds[G.roomKind(room)]||[])known.add(item);
  const additions=[],skipped=[];
  for(const model of presets[purpose]){
    const label=G.furnitureCatalog.find(item=>item.id===model)?.label||model;
    if(known.has(equivalent(model))){skipped.push({model,label,reason:'已有同类家具'});continue;}
    if((room.decor?.items?.length||0)>=40){skipped.push({model,label,reason:'家具数量已达上限'});continue;}
    const at=placementForModel(next,roomId,model);
    if(!at){skipped.push({model,label,reason:'没有避开门洞和已有家具的合适空位'});continue;}
    room.decor={kind:'none',rotation:0,x:0,z:0,scale:1,...room.decor};
    room.decor.items ||= [];
    let id='default_'+model,index=2;
    while(room.decor.items.some(item=>item.id===id))id='default_'+model+'_'+index++;
    const item={id,model,name:label+'示意',...at,scale:1};
    room.decor.items.push(item);known.add(equivalent(model));
    additions.push({id,model,label});
  }
  const rows=[],group=furnishingObject(room);
  try{
    for(const addition of additions){
      const object=group?.children.find(child=>child.userData.key===addition.id),shape=object&&objectFootprint(object);
      if(!shape)throw Error('布置预览尺寸不可用，请重新生成');
      rows.push({...addition,kind:addition.model,geometry:{x:shape.x,z:shape.z,y:shape.bottom,width:shape.width,depth:shape.depth,height:shape.top-shape.bottom,rotation:shape.rotation}});
    }
  }finally{if(group)disposeTree(group);}
  if(JSON.stringify(layout)!==original)throw Error('原布局发生意外修改');
  return {layout:G.validate(next),roomId,purpose,rows,skipped};
}

export class DefaultFurnishingDialog {
  constructor(app,{openPhotos}={}){this.app=app;this.openPhotos=openPhotos;}
  mount(){
    if(this.dialog)return;
    const dialog=document.createElement('dialog');dialog.className='hs-dialog';dialog.dataset.guardChanges='false';dialog.setAttribute('aria-labelledby','defaultFurnishingTitle');
    dialog.innerHTML=`<header class="hs-dialog-header"><h2 id="defaultFurnishingTitle">布置空间</h2><button type="button" class="hs-close" data-dialog-close aria-label="关闭布置空间">×</button></header><div class="hs-dialog-body" data-dialog-body><label>所属空间<select data-room></select></label><fieldset class="hs-choice-group"><legend>布置方式</legend><label><input type="radio" name="furnishingMode" value="default" checked><span><strong>快速默认布置</strong><small>本机生成基础家具，不消耗模型用量</small></span></label><label><input type="radio" name="furnishingMode" value="photo"><span><strong>根据照片布置</strong><small>参考房间照片，逐件核对后采用</small></span></label></fieldset><label data-purpose-label>空间用途<select data-purpose></select></label><p data-hint>只补充缺少的基础家具，保留已有家具和设备位置。</p><section data-preview aria-label="默认布置预览"></section><p data-dialog-error role="alert" tabindex="-1" hidden></p></div><footer class="hs-dialog-footer"><button type="button" class="secondary" data-dialog-close>取消</button><button type="button" class="secondary" data-regenerate hidden>重新生成预览</button><button type="button" class="hs-primary" data-next>生成预览</button></footer>`;
    this.app.root.append(dialog);this.dialog=dialog;this.q=selector=>dialog.querySelector(selector);
    for(const [kind,label]of Object.entries(furnishingPurposes))this.q('[data-purpose]').append(new Option(label,kind));
    this.q('[data-room]').onchange=()=>{this.recommend();this.reset();};
    this.q('[data-purpose]').onchange=()=>this.reset();
    dialog.querySelectorAll('[name=furnishingMode]').forEach(input=>input.onchange=()=>this.reset());
    this.q('[data-next]').onclick=()=>this.next();
    this.q('[data-regenerate]').onclick=()=>this.preview();
    dialog.addEventListener('close',()=>{this.proposal=null;this.base=null;});
  }
  mode(){return this.dialog.querySelector('[name=furnishingMode]:checked').value;}
  recommend(){const room=this.app.layout.rooms.find(item=>item.id===this.q('[data-room]').value),kind=globalThis.HomeLayout.roomPurpose(room||{});this.q('[data-purpose]').value=Object.hasOwn(furnishingPurposes,kind)?kind:'living';}
  reset(){
    this.proposal=null;this.base=null;this.q('[data-preview]').replaceChildren();HomeUI.error(this.dialog,'');
    const photo=this.mode()==='photo';this.q('[data-purpose-label]').hidden=photo;
    this.q('[data-next]').textContent=photo?'选择照片并核对':'生成预览';this.q('[data-next]').disabled=false;this.q('[data-regenerate]').hidden=true;
    this.q('[data-hint]').textContent=photo?'上传保存在本机；需要分析时再确认发送给当前视觉模型。':'只补充缺少的基础家具，保留已有家具和设备位置。';
  }
  open(preferredRoomId){
    this.mount();const rooms=this.app.layout?.rooms||[];
    if(!rooms.length){this.app.status('请先建立空间，再布置家具。',true);return;}
    this.q('[data-room]').replaceChildren(...rooms.map(room=>new Option(room.name,room.id)));
    this.q('[data-room]').value=rooms.find(room=>room.id===preferredRoomId)?.id||(this.app.selected?.type==='room'&&rooms.find(room=>room.id===this.app.selected.id)?.id)||rooms[0].id;
    this.recommend();this.reset();HomeUI.open(this.dialog);
  }
  preview(){
    try{
      HomeUI.error(this.dialog,'');this.base=JSON.stringify(this.app.layout);
      this.proposal=proposeDefaultFurnishing(this.app.layout,this.q('[data-room]').value,this.q('[data-purpose]').value);
      const host=this.q('[data-preview]');host.replaceChildren();
      const room=this.proposal.layout.rooms.find(item=>item.id===this.proposal.roomId);
      if(this.proposal.rows.length){const view=renderFurniturePlacementPreview({room,rows:this.proposal.rows,selected:new Set(this.proposal.rows.map(item=>item.id)),source:'default'});if(view)host.append(view);}
      const summary=document.createElement('p');summary.textContent=this.proposal.rows.length?`将新增 ${this.proposal.rows.length} 件家具，已有内容保留。`:'没有需要补充且能安全放置的基础家具。';host.append(summary);
      if(this.proposal.skipped.length){const list=document.createElement('ul');for(const item of this.proposal.skipped){const row=document.createElement('li');row.textContent=item.label+'：'+item.reason;list.append(row);}host.append(list);}
      this.q('[data-next]').textContent='采用布置';this.q('[data-next]').disabled=!this.proposal.rows.length;this.q('[data-regenerate]').hidden=false;
    }catch(error){this.proposal=null;this.base=null;HomeUI.error(this.dialog,error.message);}
  }
  async next(){
    if(this.mode()==='photo'){const id=this.q('[data-room]').value;HomeUI.close(this.dialog,{force:true});await this.openPhotos?.(id);return;}
    if(!this.proposal){this.preview();return;}
    if(this.base!==JSON.stringify(this.app.layout)){this.reset();HomeUI.error(this.dialog,'布局已变化，请重新生成预览。');return;}
    try{
      if(await this.app.setEdit(true)===false)return;
      // Entering edit mode may await pending work. Recheck before applying.
      if(this.base!==JSON.stringify(this.app.layout))throw Error('布局已变化，请重新生成预览。');
      const proposal=this.proposal;
      if(this.app.commit(proposal.layout,'已采用默认布置，可撤销；保存时另存新方案，原方案保留。')===true){this.app.newSchemeDraft=true;this.app.renderButtons?.();}
      HomeUI.close(this.dialog,{force:true});
    }catch(error){HomeUI.error(this.dialog,error.message);}
  }
}
