import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync('home3d/scene.mjs','utf8');
const method=source.slice(source.indexOf('  pick(event) {'),source.indexOf('  pickNearbyWaypoint(event,hit)'));
const context=vm.createContext({isRenderedHit:()=>true,openingAtWorld:()=>null});
vm.runInContext('globalThis.subject={'+method+'}',context);
const hit=(type,id,roomId)=>({object:{visible:true,userData:{type,id,roomId}},point:{y:1}});
function pick(hits,edit=false){const view={edit,point(){},outline:{children:[]},world:{children:[]},ray:{intersectObjects:()=>hits},layout:{devices:[{entityId:'light.synthetic',roomId:'room-a'},{entityId:'light.other',roomId:'room-b'}]}};return context.subject.pick.call(view,{});}
test('browsing and editing select the nearest physical furnishing before a device behind it',()=>{
 const hits=[hit('furniture','cabinet','room-a'),hit('device','light.synthetic','room-a')];
 assert.equal(pick(hits).id,'cabinet');assert.equal(pick(hits,true).type,'furniture');
});
test('bare physical furniture selects itself without targeting devices behind it or in another room',()=>{
 const cabinet=hit('furniture','cabinet','room-a');
 assert.equal(pick([cabinet]).type,'furniture');
 assert.equal(pick([cabinet,hit('room','room-a'),hit('device','light.synthetic')]).type,'furniture');
 assert.equal(pick([cabinet,hit('device','light.other')]).id,'cabinet');
 assert.equal(pick([hit('room','room-a'),cabinet]).type,'room');
});
