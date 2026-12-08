import test from 'node:test';import assert from 'node:assert/strict';import {detectPlan} from '../home3d/plan-recognition.mjs';
function fixture({colored=false,transparent=false,door=false}={}){
 const width=400,height=300,data=new Uint8ClampedArray(width*height*4).fill(255),rect=(x0,y0,x1,y1,rgb)=>{for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)data.set([...rgb,255],(y*width+x)*4);};
 if(colored)rect(30,30,370,270,[210,176,130]);
 for(const [x0,y0,x1,y1] of [[30,30,370,38],[30,262,370,270],[30,30,38,270],[362,30,370,270]])rect(x0,y0,x1,y1,[100,100,100]);
 if(door){rect(196,30,204,270,[100,100,100]);rect(196,130,204,170,[255,255,255]);}
 if(transparent)for(let i=0;i<data.length;i+=4){data[i]=123;data[i+1]=2;data[i+2]=77;data[i+3]=0;}
 return {width,height,data,widthMeters:20};
}
test('white monochrome rooms retain baseline recognition while optional door evidence is empty',()=>{
 const input=fixture(),baseline=detectPlan(input);assert.equal(baseline.regions.length,1);assert.deepEqual(detectPlan({...input,profile:'structural'}),baseline);
 for(const profile of ['door-symbols-2','door-symbols-3']){const out=detectPlan({...input,profile});assert.equal(out.regions.length,0);assert.equal(out.evidenceOnly,true);assert.equal(out.method,'auxiliary-door-symbols');}
});
test('white door leaves separate colored interiors with small closure without changing pixel coordinates under ruler changes',()=>{
 const input=fixture({colored:true,door:true}),before=input.data.slice();
 for(const profile of ['door-symbols-2','door-symbols-3']){const a=detectPlan({...input,profile,widthMeters:8}),b=detectPlan({...input,profile,widthMeters:40});assert.equal(a.regions.length,2);assert.deepEqual(a.regions.map(r=>r.points),b.regions.map(r=>r.points));assert.ok(a.regions.every(r=>r.points.every(p=>p.x>=0&&p.x<=400&&p.z>=0&&p.z<=300)));}
 assert.deepEqual(input.data,before);
});
test('hidden RGB cannot fabricate door-symbol candidates and white paper with typography remains empty',()=>{
 for(const profile of ['door-symbols-2','door-symbols-3']){assert.equal(detectPlan({...fixture({transparent:true}),profile}).regions.length,0);const input=fixture();for(let y=80;y<90;y++)for(let x=90;x<160;x++)input.data.set([40,40,40,255],(y*input.width+x)*4);assert.equal(detectPlan({...input,profile}).regions.length,0);}
});
test('colored pattern evidence remains auxiliary and cannot mutate the shared default path',()=>{
 const input=fixture({colored:true}),before=detectPlan(input);for(const profile of ['door-symbols-2','door-symbols-3']){const out=detectPlan({...input,profile});assert.equal(out.evidenceOnly,true);assert.ok(out.rawRegions.length<=60);}
 assert.deepEqual(detectPlan(input),before);assert.throws(()=>detectPlan({...input,profile:'door-symbols-4'}));
});
