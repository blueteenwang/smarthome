import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import G from '../home-layout-model.js';
const points=[{x:0,z:0},{x:4,z:0},{x:4,z:1},{x:1,z:1},{x:1,z:4},{x:0,z:4}];
const room=(id='synthetic-room')=>({id,name:'Synthetic space',spaceId:null,x:0,z:0,rotation:0,height:3,points,openings:[],decor:{kind:'none',items:[{id:'synthetic_desk',appearance:{type:'desk',style:'standard',material:'default'},x:.5,z:3,rotation:0,scale:1,color:'#556677'}]}});
const layout=()=>G.validate({...G.empty(),rooms:[room()],devices:[{entityId:'light.synthetic_fixture',roomId:'synthetic-room',x:.5,z:3,y:2.4,rotation:0}]});
test('atomic device coordinates accept a valid concave destination without validating invalid intermediate X',()=>{
 const base=layout(),before=JSON.stringify(base),selected={type:'device',id:'light.synthetic_fixture'};
 assert.throws(()=>G.updateProperty(base,selected,'x',3),/所属空间/);
 const result=G.updateProperties(base,selected,{x:3,z:.5,rotation:42});
 assert.equal(result.devices[0].x,3);assert.equal(result.devices[0].z,.5);assert.equal(result.devices[0].rotation,42);assert.equal(JSON.stringify(base),before);
});
test('atomic furniture coordinates, dimensions and color preserve its identity and reject an invalid final result',()=>{
 const base=layout(),before=JSON.stringify(base),selected={type:'furniture',id:'synthetic-room::synthetic_desk'};
 assert.throws(()=>G.updateProperty(base,selected,'x',3),/所属空间/);
 const result=G.updateProperties(base,selected,{x:3,z:.5,color:'#aabbcc',axisScale:{x:1.3,y:.8,z:1.1}}),item=result.rooms[0].decor.items[0];
 assert.equal(item.x,3);assert.equal(item.z,.5);assert.equal(item.color,'#aabbcc');assert.equal(item.id,'synthetic_desk');assert.deepEqual(item.axisScale,{x:1.3,y:.8,z:1.1});
 assert.throws(()=>G.updateProperties(base,selected,{x:3,z:3,color:'#ff0000'}),/所属空间/);assert.equal(JSON.stringify(base),before);
});
test('changing device room and coordinates in one patch applies explicit destination coordinates after the safe default',()=>{
 const base=layout();base.rooms.push({...room('target-room'),height:2,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],decor:{kind:'none'}});
 const out=G.updateProperties(base,{type:'device',id:'light.synthetic_fixture'},{x:3,z:.5,roomId:'target-room',y:1.8});
 assert.equal(out.devices[0].roomId,'target-room');assert.equal(out.devices[0].x,3);assert.equal(out.devices[0].z,.5);assert.equal(out.devices[0].y,1.8);
});
test('invalid final coordinates, unsupported nested fields and identity changes never mutate the input',()=>{
 const base=layout(),before=JSON.stringify(base),selected={type:'device',id:'light.synthetic_fixture'};
 for(const patch of [{x:3,z:3},{'appearance.axisScale.q':2},{entityId:'switch.other'},{constructor:{}},JSON.parse('{"__proto__":{"polluted":true}}')])assert.throws(()=>G.updateProperties(base,selected,patch));
 assert.equal(JSON.stringify(base),before);assert.equal({}.polluted,undefined);assert.equal(G.updateProperties(base,selected,{}),base);
});
const app=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8'),method=app.slice(app.indexOf('  applyProperties('),app.indexOf('  turnFurniture(',app.indexOf('  applyProperties(')));
const context=vm.createContext({G,console});vm.runInContext('class Fixture{'+method+'}\nthis.App=Fixture;',context);
function fixture(){const current=layout(),inputs=['x','z'].map((key,i)=>({dataset:{prop:key},value:String([3,.5][i]),type:'number',checkValidity:()=>true})),messages=[];const instance=Object.create(context.App.prototype);Object.assign(instance,{layout:current,selected:{type:'device',id:'light.synthetic_fixture'},pendingProperties:true,undo:[],propertyValues:new Map([['x','.5'],['z','3']]),clearAnglePreview(){},el:()=>({querySelectorAll:()=>inputs,querySelector:()=>null}),status:m=>messages.push(m),renderButtons(){},commit(next){this.undo.push(this.layout);this.layout=next;},scene:{},messages});return {instance,inputs};}
test('actual property form commits all changed fields as one undo step',()=>{
 const{instance}=fixture();assert.equal(instance.applyProperties(),true);assert.equal(instance.undo.length,1);assert.equal(instance.layout.devices[0].x,3);assert.equal(instance.layout.devices[0].z,.5);assert.equal(instance.pendingProperties,false);
});
test('actual invalid form leaves draft, undo stack and input values intact for correction',()=>{
 const{instance,inputs}=fixture(),before=JSON.stringify(instance.layout);inputs[1].value='3';assert.equal(instance.applyProperties(),false);assert.equal(instance.pendingProperties,true);assert.equal(instance.undo.length,0);assert.equal(JSON.stringify(instance.layout),before);assert.equal(inputs[1].value,'3');
});
