import test from 'node:test';
import assert from 'node:assert/strict';
import {repairPlanGaps} from './helpers/plan-experiments/plan-gap-repair.mjs';
function fixture({scale=1,angle=0,thickness=3,gap=10,open=false}={}){
 const width=180*scale,height=180*scale,mask=new Uint8Array(width*height),r=angle*Math.PI/180,c=Math.cos(r),s=Math.sin(r);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const dx=(x-width/2)/scale,dy=(y-height/2)/scale,u=dx*c+dy*s,v=-dx*s+dy*c;mask[y*width+x]=Number(Math.abs(v)<=thickness/2&&Math.abs(u)<65&&(u<-gap/2||(!open&&u>gap/2)));}
 return{mask,width,height};
}
test('local doorway candidates connect supported thick wall ends at multiple scales and rotations without altering input',()=>{
 for(const scale of [1,2,3])for(const angle of [0,45,90,135]){
  const input=fixture({scale,angle}),before=input.mask.slice(),result=repairPlanGaps(input);assert.ok(result.segments.length,JSON.stringify({scale,angle,stats:result.stats}));assert.ok(result.mask[90*scale*input.width+90*scale]);assert.deepEqual(input.mask,before);
 }
});
test('wall thickness changes preserve a bounded door corridor rather than filling the whole room',()=>{
 for(const thickness of [3,6,10]){const input=fixture({thickness}),result=repairPlanGaps(input);assert.equal(result.segments.length,1);assert.ok(result.stats.addedPixels<200);}
});
test('open-plan wall ends without opposite support stay open',()=>{
 for(const angle of [0,45,90,135])assert.equal(repairPlanGaps(fixture({angle,open:true})).segments.length,0);
});
test('thin dimension strokes and disconnected short furniture marks do not authorize a doorway repair',()=>{
 const thin=fixture({thickness:.5});assert.equal(repairPlanGaps(thin).segments.length,0);
 const input=fixture();input.mask.fill(0);for(let y=40;y<44;y++)for(let x=20;x<25;x++)input.mask[y*input.width+x]=1;for(let y=40;y<44;y++)for(let x=32;x<37;x++)input.mask[y*input.width+x]=1;
 assert.equal(repairPlanGaps(input).segments.length,0);
});
test('nearby parallel walls do not form a false cross-corridor bridge',()=>{
 const input=fixture();input.mask.fill(0);for(let x=20;x<150;x++)for(const y of [50,51,52,100,101,102])input.mask[y*input.width+x]=1;
 assert.equal(repairPlanGaps(input).segments.length,0);
});
