import test from 'node:test';
import assert from 'node:assert/strict';
import {HouseholdContextView,roomBasisSignature,roomHandoffSourceSignature} from '../home3d/household-context.mjs';

function fixture(t,home=false){
  const original=globalThis.document;t.after(()=>{globalThis.document=original;});
  const node=()=>({textContent:'',children:[],append(...items){this.children.push(...items);},replaceChildren(){this.children=[];}});
  globalThis.document={hidden:false,createElement:node};const nodes=new Map();
  const room={id:'synthetic-room',spaceId:'synthetic-area',name:'演示房间',devices:[],people:[],occupancy:{value:'unknown'},recentChanges:[{id:'synthetic-network',label:'不应显示的诊断读数',occurredAt:1000}],activityChanges:[]};
  const view=Object.assign(Object.create(HouseholdContextView.prototype),{renderBasis(){},renderPlan(){},active:true,roomId:home?null:room.id,host:{hidden:false},checkedAt:Date.now(),state:{rooms:[room],devices:[],people:[],recentChanges:room.recentChanges,activityChanges:[]},app:{edit:false,layout:{rooms:[{id:room.id,spaceId:room.spaceId}]}},q(s){if(!nodes.has(s))nodes.set(s,node());return nodes.get(s);}});
  return {view,nodes,room};
}
test('explicitly empty filtered activity never falls back to raw diagnostic noise at room or home scope',t=>{
  for(const home of [false,true]){
    const {view,nodes}=fixture(t,home);view.render();const list=nodes.get('[data-hc-events]');assert.equal(list.children.length,0);assert.equal(nodes.get('[data-hc-events-section]').hidden,true);assert.ok(!JSON.stringify(list.children).includes('不应显示的诊断读数'));assert.equal(nodes.get('[data-hc-count]').textContent,'');
  }
});
test('filtered activity uses a separate semantic time node and does not render raw payload as HTML',t=>{
  const {view,nodes,room}=fixture(t);room.activityChanges=[{id:'synthetic-light',label:'演示灯 · <script>关闭</script>',occurredAt:1000}];view.render();const row=nodes.get('[data-hc-events]').children[0];assert.equal(row.children.length,2);assert.equal(row.children[0].textContent,'演示灯 · <script>关闭</script>');assert.equal(row.children[1].dateTime,'1970-01-01T00:00:01.000Z');assert.ok(row.children[1].textContent);
});
test('display-only activity changes cannot invalidate planning evidence or handoff source binding',()=>{
  const room={id:'synthetic-room',spaceId:'synthetic-area',devices:[],recentChanges:[],activityChanges:[]};const a={rooms:[room],connection:{state:'online'}};const b=structuredClone(a);b.rooms[0].activityChanges=[{id:'synthetic-display',label:'演示摘要',occurredAt:2000,sources:[{adapter:'not-a-new-real-source'}]}];assert.equal(roomBasisSignature(a,room.id),roomBasisSignature(b,room.id));assert.equal(roomHandoffSourceSignature(a,room.id),roomHandoffSourceSignature(b,room.id));
  b.rooms[0].recentChanges=[{id:'synthetic-raw',occurredAt:2000,label:'实际事件摘要'}];assert.notEqual(roomBasisSignature(a,room.id),roomBasisSignature(b,room.id));
});

test('ordinary device and presence updates are visual-first while alerts remain immediately available',t=>{
 const {view,nodes,room}=fixture(t);room.activityChanges=[{id:'synthetic-lamp',category:'device',label:'演示灯开启',occurredAt:1000},{id:'synthetic-person',category:'people',label:'检测到有人',occurredAt:1000},{id:'synthetic-alert',category:'alert',label:'演示设备离线',occurredAt:1000}];
 view.render();assert.equal(nodes.get('[data-hc-events]').children.length,1);assert.equal(nodes.get('[data-hc-events]').children[0].children[0].textContent,'演示设备离线');
 view.allEvents=true;view.render();assert.equal(nodes.get('[data-hc-events]').children.length,3);
});
test('context refresh and freshness ticks reach the whole scene even while editing or showing one room',t=>{
 const {view}=fixture(t);const received=[];view.app.updateHouseholdContext=(state,options)=>received.push({state,options});view.app.edit=true;view.render();assert.equal(received.length,1);assert.equal(received[0].state,view.state);
 view.app.edit=false;view.checkedAt=Date.now()-61000;view.tick();assert.equal(received.at(-1).options.stale,true);view.active=false;view.render();assert.equal(received.at(-1).options.stale,true);
});
