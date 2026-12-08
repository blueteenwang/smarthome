import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {frameCamera} from '../home3d/display-policy.mjs';

// Synthetic floorplans only. Project with the real perspective camera rather
// than repeating the framing formula under test.
const shapes={
 long:[[0,0],[5,0],[5,22],[0,22]],
 wide:[[0,0],[24,0],[24,6],[0,6]],
 irregular:[[0,0],[6,0],[6,5],[11,5],[11,19],[3,19],[3,11],[0,11]],
};
for(const [name,outline]of Object.entries(shapes))for(const [width,height]of [[390,590],[440,700],[440,820],[844,260],[956,350],[430,430]])for(const top of [false,true])test(`phone framing keeps ${name} complete at ${width}x${height}, top=${top}`,()=>{
 const points=outline.flatMap(([x,z])=>[0,3.2].map(y=>({x:x+37,y,z:z-21}))),before=JSON.stringify(points);
 const frame=frameCamera(points,width/height,45,top,true,true);
 const camera=new THREE.PerspectiveCamera(45,width/height,.1,1000);
 camera.position.set(frame.position.x,frame.position.y,frame.position.z);
 camera.lookAt(frame.target.x,frame.target.y,frame.target.z);camera.updateMatrixWorld();
 const projected=points.map(p=>new THREE.Vector3(p.x,p.y,p.z).project(camera));
 for(const p of projected){assert.ok(Math.abs(p.x)<=.91,'horizontal crop');assert.ok(Math.abs(p.y)<=.89,'vertical crop');assert.ok(p.z>-1&&p.z<1,'depth crop');}
 const extent=axis=>Math.max(...projected.map(p=>p[axis]))-Math.min(...projected.map(p=>p[axis]));
 assert.ok(Math.max(extent('x'),extent('y'))>1.15,'floorplan too small to manipulate');
 for(const axis of ['x','y'])assert.ok(Math.abs(Math.min(...projected.map(p=>p[axis]))+Math.max(...projected.map(p=>p[axis])))<.04,'framing off center');
 assert.equal(JSON.stringify(points),before);
});

import fs from 'node:fs';
import vm from 'node:vm';
const appSource=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
function viewportFixture({width=440,height=800,offset=0,top=160,navTop=720,navHeight=80,immersive=false}={}){
 const properties=new Map(),listeners=[],queue=[];
 const win={innerWidth:width,innerHeight:height,visualViewport:{height,offsetTop:offset,addEventListener:(...args)=>listeners.push(args)},addEventListener:(...args)=>listeners.push(args),requestAnimationFrame:fn=>(queue.push(fn),queue.length)};
 const nav={getBoundingClientRect:()=>({top:navTop,bottom:navTop+navHeight,width,height:navHeight})};
 const workspace={getBoundingClientRect:()=>({top})};
 const root={dataset:{immersive:String(immersive)},style:{setProperty:(k,v)=>properties.set(k,v)},querySelector:()=>workspace,ownerDocument:{defaultView:win,querySelector:s=>s==='.side'?nav:null}};
 const realm=vm.createContext({});vm.runInContext(appSource+'\nthis.App=Home3DApp;',realm);
 const app=Object.assign(Object.create(realm.App.prototype),{root});return{app,properties,listeners,queue,win};
}
test('ordinary phone canvas budget ends above real bottom navigation',()=>{
 const f=viewportFixture();f.app.syncViewportLayout();assert.equal(f.properties.get('--h3-workspace-height'),'544px');
 f.win.visualViewport.height=650;f.app.syncViewportLayout();assert.equal(f.properties.get('--h3-workspace-height'),'482px');
});
test('immersive canvas uses visible Safari viewport and offset, independent of underlying app navigation',()=>{
 const f=viewportFixture({height:440,offset:22,top:0,navTop:350,immersive:true});f.app.syncViewportLayout();
 assert.equal(f.properties.get('--h3-visible-height'),'440px');assert.equal(f.properties.get('--h3-visible-top'),'22px');assert.equal(f.properties.get('--h3-workspace-height'),'420px');
});
test('desktop side navigation does not consume canvas vertical budget and repeated sync binds once',()=>{
 const f=viewportFixture({width:1280,height:800,top:90,navTop:0,navHeight:800});f.app.syncViewportLayout();const count=f.listeners.length;
 f.app.syncViewportLayout();assert.equal(f.listeners.length,count);assert.equal(f.properties.get('--h3-workspace-height'),'702px');
});
