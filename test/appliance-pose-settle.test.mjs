import test from 'node:test';
import assert from 'node:assert/strict';
import {createApplianceVisual,tickApplianceVisual} from '../home3d/device-visual-motion.mjs';
function source(){return {entity_id:'climate.synthetic_pose',state:'cool',available:true,stateObservation:{confirmedAt:1000,status:'fresh'},attributes:{hvac_action:'cooling',swing_mode:'vertical'}};}
function fixture(kind='climate'){
 const entity=source(),visual=createApplianceVisual(entity,kind,{now:1000}),display=visual.display;
 return {entity,display,visual,dispose(){const geometries=new Set(),materials=new Set();for(const root of [visual.root,visual.effect])root.traverse(n=>{if(n.geometry)geometries.add(n.geometry);for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])materials.add(m);});for(const g of geometries)g.dispose();for(const m of materials)m.dispose();}};
}
test('known AC off state finishes a bounded outlet pose without continuing work or airflow',()=>{
 for(const kind of ['climate','tower_ac']){
  const f=fixture(kind);try{
   tickApplianceVisual(f.display,.1,{now:1100});const initial=f.display.louver.rotation.x;
   f.entity.state='off';f.entity.attributes.hvac_action='off';
   assert.equal(tickApplianceVisual(f.display,1/60,{now:1200}),true);
   assert.equal(f.display.motionActive,false);assert.equal(f.display.state.working,false);assert.equal(f.display.flow.visible,false);assert.equal(f.display.poseAnimating,true);
   assert.ok(Math.abs(f.display.louver.rotation.x)<Math.abs(initial));
   let frames=0;while(f.display.poseAnimating&&frames<120){tickApplianceVisual(f.display,1/60,{now:1200+frames*16});frames++;}
   assert.ok(frames<120);assert.ok(f.display.louvers.every(p=>p.rotation.x===0));assert.equal(tickApplianceVisual(f.display,1/60,{now:3200}),false);assert.equal(f.display.poseAnimating,false);
  }finally{f.dispose();}
 }
});
test('idle swing settles to its mode pose while phase and working evidence remain stopped',()=>{
 const f=fixture();try{
  tickApplianceVisual(f.display,.1,{now:1100});const phase=f.display.phase;
  f.entity.attributes.hvac_action='idle';
  for(let i=0;i<90;i++)tickApplianceVisual(f.display,1/60,{now:1200+i*16});
  assert.equal(f.display.phase,phase);assert.equal(f.display.state.working,false);assert.equal(f.display.motionActive,false);assert.equal(f.display.poseAnimating,false);assert.equal(f.display.louver.rotation.x,-.2);assert.equal(f.display.flowMaterial.opacity,0);
 }finally{f.dispose();}
});
test('stale unknown offline and expired observations stop effects and freeze the last pose',()=>{
 for(const reason of ['stale','unknown','offline','expired']){
  const f=fixture();try{
   tickApplianceVisual(f.display,.1,{now:1100});const angle=f.display.louver.rotation.x;
   if(reason==='stale')f.entity.stateObservation.status='stale';if(reason==='unknown')f.entity.state='unknown';if(reason==='offline')f.entity.available=false;
   assert.equal(tickApplianceVisual(f.display,.1,{now:reason==='expired'?62000:1200}),false);assert.equal(f.display.poseAnimating,false);assert.equal(f.display.motionActive,false);assert.equal(f.display.flow.visible,false);assert.equal(f.display.louver.rotation.x,angle);
  }finally{f.dispose();}
 }
});
test('hidden inactive and paused poses do not retain animation; reduced motion settles immediately',()=>{
 for(const options of [{active:false},{animate:false},{hidden:true},{reduced:true}]){
  const f=fixture();try{
   tickApplianceVisual(f.display,.1,{now:1100});const angle=f.display.louver.rotation.x;f.entity.state='off';
   if(options.hidden)f.visual.root.visible=false;
   tickApplianceVisual(f.display,.1,{now:1200,...options});assert.equal(f.display.poseAnimating,false);assert.equal(f.display.motionActive,false);
   assert.equal(f.display.louver.rotation.x,options.reduced?0:angle);
  }finally{f.dispose();}
 }
});
