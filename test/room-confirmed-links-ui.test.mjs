import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {RoomPhotosDialog} from '../home3d/room-photos.mjs';
function fixture(t){
 const previous={document:globalThis.document,HomeUI:globalThis.HomeUI};
 const element=()=>({children:[],textContent:'',disabled:false,hidden:false,replaceChildren(...v){this.children=v;},append(...v){this.children.push(...v);},querySelectorAll(){return [];},focus(){},scrollIntoView(){}});
 const nodes=new Map(),errors=[],calls=[],consents=[];globalThis.document={createElement:element};globalThis.HomeUI={error:(_d,e)=>errors.push(e),busy(){}};t.after(()=>Object.assign(globalThis,previous));
 const f=Object.create(RoomPhotosDialog.prototype);Object.assign(f,{roomId:'synthetic-room',photos:[],dialog:{},token:1,app:{dirty:false,saved:{revision:1},layout:{rooms:[{id:'synthetic-room',name:'示例房间'}]},getVisualConsent:async v=>{consents.push(v);return false;}},q(s){if(!nodes.has(s))nodes.set(s,element());return nodes.get(s);}});
 f.app.api=async(path,options)=>{calls.push({path,options});return path.endsWith('/photos')?{photos:[]}:{job:null,contextToken:'synthetic-context',model:'synthetic-model',confirmedPhotoLinkCount:2};};return {f,errors,calls,consents,node:s=>f.q(s)};
}
const ready=()=>({id:'synthetic-job',status:'ready',recoveryPending:true,recoveryCommitted:false,canDiscardUncommitted:true,preview:{}});
test('refresh exposes only validated confirmed-marker counts and fresh consent receives the same scope',async t=>{
 const {f,node,consents,calls}=fixture(t);await f.refresh();assert.match(node('[data-model]').textContent,/可复用 2 个已确认照片标记/);await f.generate();assert.equal(consents[0].confirmedPhotoLinkCount,2);assert.equal(calls.filter(c=>c.options).length,0);
 f.app.api=async path=>path.endsWith('/photos')?{photos:[]}:{contextToken:'new',confirmedPhotoLinkCount:'<private>'};await f.refresh();assert.equal(f.confirmedPhotoLinkCount,0);assert.doesNotMatch(node('[data-model]').textContent,/private|可复用/);
});
test('an unknown application remains locked until explicit reread proves discard is safe',async t=>{
 const {f,node,calls,errors}=fixture(t);f.job=ready();const pending=f.pendingApply={roomId:f.roomId,jobId:f.job.id,job:f.job,body:{jobId:f.job.id},reread:false};f.render();assert.equal(node('[data-discard]').disabled,true);await f.discardAndGenerate();assert.equal(calls.length,0);assert.equal(f.pendingApply,pending);assert.match(errors.at(-1),/先重读/);
 pending.reread=true;f.render();assert.equal(node('[data-discard]').disabled,false);assert.equal(node('[data-generate]').hidden,true);
});
test('successful explicit discard clears only that pending job and requests fresh consent without a model POST',async t=>{
 const {f,calls,consents}=fixture(t);f.job=ready();f.pendingApply={roomId:f.roomId,jobId:f.job.id,reread:true};f.app.api=async(path,options)=>{calls.push({path,options});if(options)return {job:{...f.job,status:'cancelled',discardedUncommitted:true}};return path.endsWith('/photos')?{photos:[]}:{job:f.job,contextToken:'new',confirmedPhotoLinkCount:1};};
 await f.discardAndGenerate();assert.equal(f.pendingApply,null);assert.equal(calls.filter(c=>c.options).length,1);assert.equal(JSON.parse(calls[0].options.body).discardUncommitted,true);assert.equal(consents.length,1);
});
test('failed discard or late response after room change retains the pending application and never opens consent',async t=>{
 for(const mode of ['failed','changed']){const {f,calls,consents}=fixture(t);f.job=ready();const pending=f.pendingApply={roomId:f.roomId,jobId:f.job.id,reread:true};f.app.api=async(path,options)=>{calls.push({path,options});if(mode==='failed')throw Error('synthetic storage unavailable');f.roomId='another-room';return {job:{...f.job,status:'cancelled',discardedUncommitted:true}};};await f.discardAndGenerate();assert.equal(f.pendingApply,pending);assert.equal(consents.length,0);assert.equal(calls.length,1);}
});
test('the shared consent describes confirmed image coordinates without describing them as 3D positions',async()=>{
 const messages=[];const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');const context=vm.createContext({HomeUI:{confirm:async v=>{messages.push(v);return false;}}});vm.runInContext(source+'\nglobalThis.App=Home3DApp;',context);await context.App.prototype.getVisualConsent({purpose:'根据参考照片生成空间',photoCount:2,confirmedPhotoLinkCount:3});assert.match(messages[0].message,/临时编号发送 3 个已确认照片标记及其画面位置/);assert.match(messages[0].message,/不是三维坐标/);assert.match(messages[0].message,/不发送 HA 凭据或真实设备标识/);
});
