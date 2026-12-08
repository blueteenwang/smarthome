const test=require('node:test');
const assert=require('node:assert/strict');
const G=require('../home-layout-model');
function fixture(domain='light') {
  return G.validate({...G.empty(),rooms:[{id:'synthetic-room',name:'Synthetic room',spaceId:null,x:0,z:0,rotation:0,height:2.7,
    points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[]}}],
    devices:[{entityId:domain+'.synthetic',roomId:'synthetic-room',x:0,z:0,y:2.5,rotation:0}]});
}
test('light display settings persist partially through ordinary updates, reset, JSON save and auto placement',()=>{
  const original=fixture(),selection={type:'device',id:'light.synthetic'};
  const values={type:'downlight',range:3.5,intensity:1.4,direction:123.5,tilt:35};
  let next=original;
  for(const [key,value]of Object.entries(values))next=G.updateProperty(next,selection,'lighting.'+key,value);
  assert.deepEqual(next.devices[0].lighting,values);assert.equal(original.devices[0].lighting,undefined);
  const restored=G.validate(JSON.parse(JSON.stringify(next)));
  assert.deepEqual(restored.devices[0].lighting,values);
  assert.deepEqual(G.updateProperty(restored,selection,'x',.2).devices[0].lighting,values);
  assert.deepEqual(G.autoPlace(restored,{devices:[]}).layout.devices[0].lighting,values);
  assert.equal(G.updateProperty(restored,selection,'lighting',null).devices[0].lighting,undefined);
  assert.equal(JSON.stringify(next).includes('preview'),false);
});
test('strict nested light settings reject unknown fields, prototypes, accessors and non-finite or out-of-range numbers',()=>{
  const valid=fixture(),invalid=[{range:NaN},{range:Infinity},{range:.29},{range:8.01},{intensity:-.1},
    {intensity:2.01},{direction:360},{direction:-1},{tilt:71},{type:'constructor'},{beamAngle:60},{preview:true},
    JSON.parse('{"__proto__":{"polluted":true}}'),{constructor:'light'},Object.assign(Object.create({range:2}),{intensity:1})];
  const accessor={};Object.defineProperty(accessor,'range',{get(){throw Error('getter must not run')},enumerable:true});invalid.push(accessor);
  for(const lighting of invalid)assert.throws(()=>G.validate({...valid,devices:[{...valid.devices[0],lighting}]}));
  for(const domain of ['switch','sensor','fan'])assert.throws(()=>G.validate({...fixture(domain),
    devices:[{...fixture(domain).devices[0],lighting:{type:'ceiling'}}]}));
  assert.equal({}.polluted,undefined);
});
