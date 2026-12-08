import {createBindingPicker} from './binding-picker.mjs';
import {bindingCandidates} from './binding-candidates.mjs';
import {splitLaundryFurniture} from './laundry-split.mjs';
import {deviceChoices,deviceGroups} from './device-groups.mjs';
export class LaundrySplitDialog {
  constructor({root,getState,apply}){this.root=root;this.getState=getState;this.apply=apply;}
  open({selectionId,sourceModel,sourceFrame,trigger}){
    const state=this.getState();if(!state.active||!state.edit||state.selectedId!==selectionId)return false;
    const [roomId,itemId]=selectionId.split('::'),snapshot=JSON.stringify(state.layout);
    this.dialog?.remove();const dialog=document.createElement('dialog');this.dialog=dialog;
    dialog.className='hs-task-dialog';dialog.setAttribute('aria-label','拆分洗衣机与干衣机');
    const groups=deviceGroups(state.catalog.devices);
    const choices=deviceChoices(state.catalog.devices);
    const room=state.layout.rooms.find(r=>r.id===roomId),localGroups=room?.spaceId?groups.filter(g=>g.members.some(d=>d.space?.provenance!=='name-inference'&&[d.space?.id,d.space?.registryId,...(d.space?.sourceAreaIds||[])].includes(room.spaceId))):[];
    const candidates=localGroups;
    const washers=candidates.filter(g=>g.members.some(d=>['washer','washing_machine'].includes(d.attributes?.device_class)));
    const dryers=candidates.filter(g=>g.members.some(d=>d.attributes?.device_class==='dryer'));
    const defaults=washers.length===1&&dryers.length===1&&washers[0].primary.deviceId!==dryers[0].primary.deviceId;
    dialog.innerHTML=`<form><header class="hs-dialog-header"><h2>拆分洗衣机与干衣机</h2><button type="button" data-dialog-close aria-label="关闭">×</button></header><div class="hs-dialog-body"><p>下方洗衣机、上方干衣机将分别选中和调整，上柜单独保留。位置、尺寸与配色保持，可撤销。</p><div data-laundry-binding="washer"></div><div data-laundry-binding="dryer"></div><p>关联已有 HA 设备后，在各自模型上查看状态与操作；可暂不关联真实设备，仅拆分示意模型。本次不会操作机器。</p><p data-dialog-error role="alert" hidden></p></div><footer class="hs-dialog-footer"><button type="button" data-dialog-close>取消</button><button type="submit" class="hs-primary">拆分并保留位置</button></footer></form>`;
    this.root.append(dialog);const form=dialog.querySelector('form');
    const choiceIds=new Set(choices.map(d=>d.entity_id));
    for(const kind of ['washer','dryer']){const recommended=new Set(groups.filter(g=>g.members.some(d=>kind==='washer'?['washer','washing_machine'].includes(d.attributes?.device_class):d.attributes?.device_class==='dryer')).map(g=>g.primary.entity_id)),selected=defaults?(kind==='washer'?washers:dryers)[0].primary.entity_id:'';
     const picker=createBindingPicker({document:dialog.ownerDocument||document,label:kind==='washer'?'关联洗衣机':'关联干衣机',currentId:selected,prefixOptions:[['','暂不关联真实设备']],attributes:{name:kind},getContext:()=>({catalog:this.getState().catalog,layout:this.getState().layout,roomId,kind,eligible:d=>choiceIds.has(d.entity_id),recommends:d=>recommended.has(d.entity_id)})});dialog.querySelector('[data-laundry-binding="'+kind+'"]').append(picker.root);
    }
    form.onsubmit=event=>{
      event.preventDefault();globalThis.HomeUI.error(dialog,'');
      try{
        const current=this.getState();
        if(!current.active||!current.edit||current.selectedId!==selectionId||JSON.stringify(current.layout)!==snapshot)throw Error('当前布局已变化，请关闭后重新选择这个组合。');
        const washerEntityId=form.elements.washer.value,dryerEntityId=form.elements.dryer.value;
        if(Boolean(washerEntityId)!==Boolean(dryerEntityId))throw Error('请分别选择两台设备，或都选择暂不关联。');
        if(washerEntityId){
          const washer=current.catalog.devices.find(d=>d.entity_id===washerEntityId),dryer=current.catalog.devices.find(d=>d.entity_id===dryerEntityId);
          if(!washer||!dryer)throw Error('所选设备已不可用，请重新选择。');

          if(washerEntityId===dryerEntityId||washer.deviceId&&washer.deviceId===dryer.deviceId)throw Error('洗衣机和干衣机必须选择两台不同设备。');
          const available=new Set(bindingCandidates({catalog:current.catalog,layout:current.layout,roomId,scope:'all',typeMode:'compatible',eligible:d=>choiceIds.has(d.entity_id)}).map(row=>row.id));if(!available.has(washerEntityId)||!available.has(dryerEntityId))throw Error('所选设备状态已变化，请刷新列表后重新选择。');
        }
        globalThis.HomeUI.busy(dialog,true);
        const next=splitLaundryFurniture(current.layout,roomId,itemId,{sourceModel,sourceFrame,...(washerEntityId?{washerEntityId,dryerEntityId}:{})});
        const selection=washerEntityId?{type:'device',id:washerEntityId}:{type:'furniture',id:roomId+'::'+itemId.slice(0,48)+'_washer'};
        if(this.apply(next,selection)===false)throw Error('当前修改尚未应用，请检查布局后重试。');
        globalThis.HomeUI.busy(dialog,false);globalThis.HomeUI.close(dialog,{force:true});
      }catch(error){globalThis.HomeUI.busy(dialog,false);globalThis.HomeUI.error(dialog,error.message||'拆分失败，请重试。');}
    };
    globalThis.HomeUI.open(dialog,trigger);return true;
  }
}
