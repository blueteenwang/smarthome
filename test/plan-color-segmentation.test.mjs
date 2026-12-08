import test from 'node:test';
import assert from 'node:assert/strict';
import {detectPlan} from '../home3d/plan-recognition.mjs';
function fixture({floor=[220,125,55],wall=[155,155,155]}={}){
 const width=320,height=240,data=new Uint8ClampedArray(width*height*4).fill(255);
 function rect(x1,y1,x2,y2,color){for(let y=y1;y<y2;y++)for(let x=x1;x<x2;x++)data.set([...color,255],(y*width+x)*4)}
 rect(36,36,284,204,floor);rect(30,30,290,36,wall);rect(30,204,290,210,wall);rect(30,30,36,210,wall);rect(284,30,290,210,wall);rect(157,30,163,210,wall);
 return {width,height,data,widthMeters:16,profile:'light',rect};
}
test('saturated flooring does not become wall fill inside neutral light-wall rooms',()=>{
 for(const floor of [[220,125,55],[65,135,185],[185,105,75]]){const image=fixture({floor});const result=detectPlan(image);assert.equal(result.regions.length,2);assert.ok(result.regions.every(region=>region.area>10))}
});
test('black and white plans and slightly tinted light-gray walls retain both rooms',()=>{
 for(const wall of [[20,20,20],[155,155,155],[150,156,160]]){const image=fixture({floor:[255,255,255],wall});assert.equal(detectPlan(image).regions.length,2)}
});
test('colored poster frames and small black text loops cannot add closed room candidates',()=>{
 const image=fixture();const brown=[140,75,25];image.rect(4,4,316,7,brown);image.rect(4,233,316,236,brown);image.rect(4,4,7,236,brown);image.rect(313,4,316,236,brown);
 for(const x of [65,205]){image.rect(x,80,x+12,82,[15,15,15]);image.rect(x,90,x+12,92,[15,15,15]);image.rect(x,80,x+2,92,[15,15,15]);image.rect(x+10,80,x+12,92,[15,15,15])}
 const result=detectPlan(image);assert.equal(result.regions.length,2);assert.ok(result.regions.every(region=>region.points.every(point=>point.x>=30&&point.x<=290&&point.z>=30&&point.z<=210)));
});
test('transparent dark pixels remain white background instead of enclosed structural ink',()=>{
 const image=fixture({floor:[255,255,255]});for(let y=100;y<120;y++)for(let x=60;x<100;x++)image.data.set([0,0,0,0],(y*image.width+x)*4);assert.equal(detectPlan(image).regions.length,2);
});
