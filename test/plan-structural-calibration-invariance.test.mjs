import test from 'node:test';
import assert from 'node:assert/strict';
import {detectPlan} from '../home3d/plan-recognition.mjs';
// A synthetic chamfered corner exposes metre-based outline simplification:
// room topology alone is insufficient if the vertices change with the ruler.
function drawing(transpose=false){
 const width=320,height=320,data=new Uint8ClampedArray(width*height*4).fill(255);
 const pixel=(x,y)=>{if(transpose)[x,y]=[y,x];data.set([120,120,120,255],(y*width+x)*4);};
 const rect=(a,b,c,d)=>{for(let y=b;y<d;y++)for(let x=a;x<c;x++)pixel(x,y);};
 rect(30,30,270,35);rect(30,205,290,210);rect(30,30,35,210);rect(285,50,290,210);
 for(let offset=0;offset<25;offset++)rect(265+offset,30+offset,270+offset,35+offset);
 return {data,width,height,profile:'structural'};
}
test('structural image-space vertices are identical for all supported metre calibrations',()=>{
 for(const transpose of [false,true]){
  const image=drawing(transpose),baseline=detectPlan({...image,widthMeters:20}),points=baseline.rawRegions.map(region=>region.points);
  assert.equal(baseline.regions.length,1);assert.ok(points[0].length>4,'chamfer must remain visible');
  for(const widthMeters of [1,2,7.3,19.9,20,20.3,70,120]){
   const result=detectPlan({...image,widthMeters});assert.deepEqual(result.rawRegions.map(region=>region.points),points);
   assert.deepEqual(result.rawRegions.map(({recommended,reason,conflictsWith})=>({recommended,reason,conflictsWith})),baseline.rawRegions.map(({recommended,reason,conflictsWith})=>({recommended,reason,conflictsWith})));
  }
 }
});
