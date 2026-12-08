import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomExperience} from '../home3d/room-experience.mjs';
function fixture(t){
 const previous=globalThis.Option;globalThis.Option=class{};t.after(()=>globalThis.Option=previous);
 const nodes=new Map(),f=Object.create(RoomExperience.prototype);let requests=0;
 Object.assign(f,{app:{edit:false,layout:{rooms:[{id:'synthetic-room'}]},api:async()=>{requests++;throw Error('render cannot analyze');}},roomId:'synthetic-room',mode:'photo',header:{querySelectorAll:()=>[]},status:{setAttribute(){}},navigation:{},state:{photos:[{id:'synthetic-photo'}],views:[],cameras:[],stale:true,manualAnchorCount:1},q(s){if(!nodes.has(s))nodes.set(s,{parentElement:{},replaceChildren(){}});return nodes.get(s);},renderNavigation(){},renderPhoto(){},renderDevices(){},renderSelection(){}});
 return {f,text:()=>f.q('[data-rx-status]').textContent,requests:()=>requests};
}
test('retained user markers remain usable when geometric model analysis expires, with no repeat analysis',t=>{
 const {f,text,requests}=fixture(t);f.render();assert.match(text(),/已保留 1 个照片设备标记，可直接查看或调整/);assert.match(text(),/其他模型建议已过期，可按需重新定位/);assert.doesNotMatch(text(),/已变化，请重新定位/);assert.equal(requests(),0);
});
test('missing or invalid retained counts cannot disguise an expired model-only result',t=>{
 const {f,text}=fixture(t);for(const count of [0,-1,'1',NaN,undefined]){f.state.manualAnchorCount=count;f.render();assert.equal(text(),'空间结构或设备关联已变化，请重新定位');}
});
test('a current job retains visible progress while existing confirmed markers do not imply model completion',t=>{
 const {f,text,requests}=fixture(t);f.state.job={status:'running',model:'synthetic-model',startedAt:Date.now()};f.render();assert.match(text(),/正在使用 synthetic-model 定位照片物件/);assert.equal(f.q('[data-rx-analyze]').disabled,true);assert.equal(requests(),0);
});
