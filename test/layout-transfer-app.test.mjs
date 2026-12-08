import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {createLayoutTransfer,parseLayoutTransfer} from '../home3d/layout-transfer.mjs';
import {createImportReview} from '../home3d/layout-transfer-dialog.mjs';
const require=createRequire(import.meta.url),G=require('../home-layout-model');
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
const originalImage='11111111-1111-4111-8111-111111111111',uploadedImage='22222222-2222-4222-8222-222222222222';
function png(){const bytes=Buffer.alloc(33);Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);bytes.writeUInt32BE(13,8);bytes.write('IHDR',12);bytes.writeUInt32BE(4,16);bytes.writeUInt32BE(3,20);return bytes;}
function layout({plan=false,revision=7}={}){const value=G.empty();value.revision=revision;if(plan)value.plan={imageId:originalImage,x:0,z:0,width:4,depth:3,rotation:0,opacity:.5};return G.validate(value);}
function file(value){const text=JSON.stringify(createLayoutTransfer(value,{validate:G.validate,image:value.plan?'data:image/png;base64,'+png().toString('base64'):null}));return {name:'synthetic-layout.json',size:Buffer.byteLength(text),text:async()=>text};}
function fixture({plan=false,fetchImpl,apiImpl}={}){
 const downloads=[],requests=[],uploads=[],commits=[],statuses=[];let dialog;
 class Reader{readAsDataURL(blob){blob.arrayBuffer().then(bytes=>{this.result='data:image/png;base64,'+Buffer.from(bytes).toString('base64');this.onload();}).catch(()=>this.onerror());}}
 const context=vm.createContext({HomeLayout:G,structuredClone,Blob,Uint8Array,atob,FileReader:Reader,createLayoutTransfer,parseLayoutTransfer,location:{},setTimeout:()=>0,clearTimeout(){},URL:{createObjectURL(blob){downloads.push(blob);return 'blob:synthetic';},revokeObjectURL(){}},document:{createElement(){return {click(){},href:'',download:''};}},fetch:async(...args)=>{requests.push(args);return fetchImpl?fetchImpl(...args):{ok:true,blob:async()=>new Blob([png()],{type:'image/png'})};},openLayoutImport(options){dialog=options;return {close(){}};}});
 vm.runInContext(source+'\nglobalThis.App=Home3DApp;',context);
 const app=Object.create(context.App.prototype);Object.assign(app,{layout:layout({plan}),saved:layout({revision:7}),active:true,edit:true,busy:false,pendingProperties:false,renderButtons(){},el(){return {};},status:(...args)=>statuses.push(args),scene:{fit(){}},commit(next){commits.push(next);this.layout=next;return true;},api:async(...args)=>{uploads.push(args);return apiImpl?apiImpl(...args):{id:uploadedImage};},setEdit(value){this.edit=value;}});
 return {app,downloads,requests,uploads,commits,statuses,dialog:()=>dialog};
}
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
test('actual export uses one layout and plan snapshot while source changes during fetch',async()=>{
 const wait=deferred(),f=fixture({plan:true,fetchImpl:()=>wait.promise});const expected=structuredClone(f.app.layout);const operation=f.app.exportLayout();f.app.layout=layout();wait.resolve({ok:true,blob:async()=>new Blob([png()],{type:'image/png'})});await operation;
 assert.equal(f.downloads.length,1);assert.equal(f.requests[0][0],'/api/home3d/image/'+originalImage);const payload=parseLayoutTransfer(await f.downloads[0].text(),{validate:G.validate});assert.deepEqual(payload.layout,expected);assert.equal(payload.image,'data:image/png;base64,'+png().toString('base64'));
});
test('actual export fails closed if the floorplan cannot be read',async()=>{const f=fixture({plan:true,fetchImpl:async()=>({ok:false})});await f.app.exportLayout();assert.equal(f.downloads.length,0);assert.match(f.statuses.at(-1)[0],/未生成不完整备份/);});
test('file inspection and cancellation perform no upload, commit or layout change',async()=>{
 const f=fixture(),before=structuredClone(f.app.layout);f.app.importJSON();const d=f.dialog(),review=createImportReview({parseFile:d.parseFile,apply:d.apply});assert.equal(await review.select(file(layout({plan:true}))),true);review.reset();assert.equal(await review.confirm(),false);assert.equal(f.uploads.length,0);assert.equal(f.commits.length,0);assert.deepEqual(f.app.layout,before);
});
test('invalid file is rejected before upload or draft mutation',async()=>{const f=fixture();f.app.importJSON();await assert.rejects(f.dialog().parseFile({size:7,text:async()=>'{broken'}),/格式无效/);assert.equal(f.uploads.length,0);assert.equal(f.commits.length,0);});
test('successful import uses current destination revision, remaps embedded image and saves as new scheme',async()=>{
 const f=fixture();f.app.importJSON();const payload=await f.dialog().parseFile(file(layout({plan:true,revision:1})));await f.dialog().apply(payload,{isCurrent:()=>true});assert.equal(f.uploads.length,1);assert.equal(f.commits.length,1);assert.equal(f.commits[0].revision,7);assert.equal(f.commits[0].plan.imageId,uploadedImage);assert.equal(f.app.newSchemeDraft,true);assert.equal(f.app.saved.revision,7);assert.equal(f.app.busy,false);
});
test('late upload cannot replace a draft edited while upload was pending',async()=>{
 const wait=deferred(),f=fixture({apiImpl:()=>wait.promise});f.app.importJSON();const payload=await f.dialog().parseFile(file(layout({plan:true})));const apply=f.dialog().apply(payload,{isCurrent:()=>true});f.app.layout.revision=8;const changed=structuredClone(f.app.layout);wait.resolve({id:uploadedImage});await assert.rejects(apply,/已变化/);assert.deepEqual(f.app.layout,changed);assert.equal(f.commits.length,0);assert.equal(f.app.busy,false);
});
test('cancelled review and changed destination revision prevent uploading or committing',async()=>{
 for(const reason of ['cancel','revision']){const f=fixture();f.app.importJSON();const payload=await f.dialog().parseFile(file(layout({plan:true})));if(reason==='revision')f.app.saved.revision=8;await assert.rejects(f.dialog().apply(payload,{isCurrent:()=>reason!=='cancel'}),/已变化/);assert.equal(f.uploads.length,0);assert.equal(f.commits.length,0);}
});
test('upload failure preserves original layout, revision and scheme state',async()=>{
 const f=fixture({apiImpl:async()=>{throw Error('Synthetic upload failure');}}),before=structuredClone(f.app.layout);f.app.importJSON();const payload=await f.dialog().parseFile(file(layout({plan:true})));await assert.rejects(f.dialog().apply(payload,{isCurrent:()=>true}),/upload failure/);assert.deepEqual(f.app.layout,before);assert.equal(f.app.saved.revision,7);assert.equal(f.app.newSchemeDraft,undefined);assert.equal(f.commits.length,0);assert.equal(f.app.busy,false);
});
test('pending property input blocks both import and export without discarding input',async()=>{const f=fixture();f.app.pendingProperties=true;f.app.importJSON();await f.app.exportLayout();assert.equal(f.dialog(),undefined);assert.equal(f.downloads.length,0);assert.equal(f.app.pendingProperties,true);assert.equal(f.commits.length,0);});
test('saving an imported draft uses save-as scheme instead of overwriting current layout',async()=>{
 const f=fixture();f.app.importJSON();const payload=await f.dialog().parseFile(file(layout({plan:true})));await f.dialog().apply(payload,{isCurrent:()=>true});let saveAs=0;f.app.layoutSchemes={saveAs:async()=>{saveAs++;return true;}};await f.app.save();assert.equal(saveAs,1);assert.equal(f.uploads.length,1,'only embedded image upload; no layout PUT');assert.equal(f.app.saved.revision,7);
});
test('a save started after review opened blocks import and retains the other task busy state',async()=>{
 const f=fixture(),before=structuredClone(f.app.layout);f.app.importJSON();const payload=await f.dialog().parseFile(file(layout({plan:true})));f.app.busy=true;
 await assert.rejects(f.dialog().apply(payload,{isCurrent:()=>true}),/保存任务已变化/);
 assert.equal(f.uploads.length,0);assert.equal(f.commits.length,0);assert.equal(f.app.busy,true);assert.deepEqual(f.app.layout,before);assert.equal(f.app.saved.revision,7);
});
test('leaving the 3D page closes and invalidates its import dialog',()=>{
 const method=fixture().app.setActive.toString();
 assert.match(method,/if\(!active\)this\.layoutImport\?\.close\(\)/);
});
