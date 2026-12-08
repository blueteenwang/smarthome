import {LAYERED_HEADBOARD_LIGHT_LAYOUT} from './layered-headboard-wall.mjs';
import {ENTRY_LIGHT_LAYOUT} from './recessed-entry-cabinet.mjs';
import {MIRROR_LIGHT_LAYOUT} from './bathroom-vanity.mjs';
import {DOUBLE_HANGING_LIGHT_LAYOUT} from './quiet-bedroom-details.mjs';
import * as SharedAppearance from '../home-appearance-model.js';
// Original model metres, shared by the shelf geometry and editable light templates.
export const STUDY_WALL_SHELF_LAYOUT=Object.freeze({
 levels:Object.freeze([.74,1.15,1.56,1.97,2.3825]),thickness:.035,
 bays:Object.freeze([Object.freeze({x:-.75,width:.725}),Object.freeze({x:.255,width:1.215})]),
 lightColumns:Object.freeze([Object.freeze({key:'glass_left',name:'灰玻左列',x:-.93,width:.325}),Object.freeze({key:'glass_right',name:'灰玻右列',x:-.57,width:.325}),Object.freeze({key:'open',name:'开放层板',x:.255,width:1.165})]),
});
export function getCabinetLightPreset(item){
 const A=SharedAppearance.default||globalThis.HomeObjectAppearance;let appearance;try{appearance=A.normalizeFurniture(item);}catch{return null;}
 if(appearance?.type==='shoe_cabinet'&&appearance.style==='recessed_console')return {id:'entry_vertical_strips',label:'生成端景上下竖灯带',buttonLabel:'按端景位添加灯带',slotLabel:'端景灯位',color:'#fff2df',slots:ENTRY_LIGHT_LAYOUT.map(slot=>({...slot}))};
 if(appearance?.type==='wallpanel'&&appearance.style==='layered_headboard')return {id:'headboard_edge_strips',label:'生成背景边缘灯带',buttonLabel:'按背景边缘添加灯带',slotLabel:'背景灯位',color:'#ffcf91',slots:LAYERED_HEADBOARD_LIGHT_LAYOUT.map(slot=>({...slot}))};
 if(appearance?.type==='mirror_cabinet'&&['standard','triple'].includes(appearance.style))return {id:'mirror_vertical_strips',label:'生成镜面双竖灯带',buttonLabel:'按镜面添加灯带',slotLabel:'镜面灯位',color:'#fff2df',slots:MIRROR_LIGHT_LAYOUT.map(slot=>({...slot}))};
 if(appearance?.type==='wardrobe'&&appearance.style==='smoked_double_hanging')return {id:'hanging_strips',label:'按层板生成灯带',slots:DOUBLE_HANGING_LIGHT_LAYOUT.map(slot=>({...slot}))};
 if(appearance?.type!=='bookcase'||appearance.style!=='study_wall')return null;
 const slots=STUDY_WALL_SHELF_LAYOUT.lightColumns.flatMap(column=>STUDY_WALL_SHELF_LAYOUT.levels.slice(1).map((level,index)=>({key:column.key+'_'+index,name:column.name+'灯带 '+(index+1),x:column.x,y:level-STUDY_WALL_SHELF_LAYOUT.thickness/2-.006-.002,z:.142,width:column.width,height:.012,depth:.012,rotation:0,tilt:0})));
 return {id:'shelf_strips',label:'按层板生成灯带',slots};
}
const spatial=['x','y','z','width','height','depth'];
const sameSlot=(light,slot)=>light.style==='strip'&&spatial.every(key=>Number.isFinite(light[key])&&Math.abs(light[key]-slot[key])<=.001+1e-10)&&['rotation','tilt'].every(key=>Number.isFinite(light[key])&&Math.abs(light[key]-slot[key])<=.001);
/** Returns only newly generated ordinary editable lights. Never changes existing lights. */
export function generateShelfLights(preset,{makeId,lightEntityId,color=preset?.color??'#ffcf91',existing=[]}={}){
 if(!preset||!Array.isArray(preset.slots)||!Array.isArray(existing)||existing.length>16)throw Error('层板灯带预设无效');
 if(typeof makeId!=='function'||!/^#[0-9a-f]{6}$/i.test(color)||lightEntityId!==undefined&&lightEntityId!==''&&!/^(light|switch)\.[a-z0-9_]+$/.test(lightEntityId))throw Error('层板灯带颜色或回路无效');
 const pending=[];for(const slot of preset.slots){if(!slot||spatial.some(key=>!Number.isFinite(slot[key]))||['width','height','depth'].some(key=>slot[key]<=0)||!Number.isFinite(slot.rotation)||!Number.isFinite(slot.tilt))throw Error('层板灯带位置或尺寸无效');if(![...existing,...pending.map(x=>({...x,style:'strip'}))].some(light=>sameSlot(light,slot)))pending.push(slot);}
 if(existing.length+pending.length>16)throw Error('生成后将超过每件家具16盏装饰灯，请先删除部分灯具或调整现有灯具。');
 const ids=new Set(existing.map(light=>light.id));return pending.map(slot=>{const id='dl_'+String(makeId()).replaceAll('-','').slice(0,40);if(!/^dl_[A-Za-z0-9_]{1,40}$/.test(id)||ids.has(id))throw Error('无法生成唯一灯具标识，请重试。');ids.add(id);return {id,name:slot.name||'层板灯带',style:'strip',...Object.fromEntries([...spatial,'rotation','tilt'].map(key=>[key,slot[key]])),color,...(lightEntityId?{lightEntityId}:{})};});
}
