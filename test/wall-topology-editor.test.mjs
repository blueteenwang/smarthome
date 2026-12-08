import test from 'node:test';
import assert from 'node:assert/strict';
import Model from '../home-layout-model.js';
import {analyzeSharedWalls,repairSharedWallOpenings} from '../home3d/shared-wall-model.mjs';
import {WallTopologyEditor} from '../home3d/wall-topology-editor.mjs';
class Node extends EventTarget {
 constructor(tag,doc){super();this.tagName=tag.toUpperCase();this.ownerDocument=doc;this.children=[];this.dataset={};this.attributes={};this.textContent='';this.checked=false;}
 append(...nodes){for(const node of nodes){this.children.push(node);node.parentNode=this;}}
 replaceChildren(...nodes){this.children=[];this.append(...nodes);}
 setAttribute(key,value){this.attributes[key]=value;}getAttribute(key){return this.attributes[key];}
 remove(){if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(n=>n!==this);this.removed=true;}
 focus(){this.ownerDocument.activeElement=this;}close(){this.open=false;this.dispatchEvent(new Event('close'));}
}
function fixture({conflict=false,onApply}={}){
 const room=(id,x)=>({id,name:'<Synthetic '+id+'>',spaceId:null,x,z:0,rotation:0,height:2.7,color:'#445566',points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[]});
 const a=room('a',0),b=room('b',4.15);a.openings=[{wall:1,type:'door',offset:.5,width:.9}];if(conflict)b.openings=[{wall:3,type:'window',offset:.5,width:1.1}];
 let layout=Model.validate({...Model.empty(),rooms:[a,b]}),active=true,allowDiscard=false,writes=0,confirmations=0;layout.revision=7;
 const original=structuredClone(layout),doc={hidden:false,createElement:tag=>new Node(tag,doc),defaultView:{Event}};doc.body=new Node('body',doc);
 globalThis.document=doc;globalThis.HomeLayout=Model;globalThis.HomeUI={open(d){d.open=true;d.dirty=false;d.addEventListener('change',()=>d.dirty=true);},clean(d){d.dirty=false;},close(d,{force=false}={}){if(d.busy)return false;if(!force&&d.dirty){confirmations++;if(!allowDiscard)return false;}d.close();return true;},busy(d,b){d.busy=b;d.setAttribute('aria-busy',String(b));},error(d,message){d.lastError=message;}};
 const located=[],opening=[],statuses=[],editor=new WallTopologyEditor({getLayout:()=>layout,analyze:analyzeSharedWalls,repair:repairSharedWallOpenings,isActive:()=>active,onApply:async(next,revision,context)=>{writes++;return onApply?onApply(next,revision,context):undefined;},onLocate:issue=>located.push({issue,dialogOpen:Boolean(editor.dialog?.open)}),onOpenOpening:issue=>opening.push({issue,dialogOpen:Boolean(editor.dialog?.open)}),onStatus:(...args)=>statuses.push(args)});
 const select=()=>{const issue=editor.issues().find(i=>i.repairable);assert.ok(issue);assert.equal(editor.select(issue.id,true),true);return issue;};
 return {editor,doc,original,located,opening,statuses,select,get layout(){return layout;},set layout(value){layout=value;},get writes(){return writes;},get confirmations(){return confirmations;},set active(value){active=value;},discard(){allowDiscard=true;}};
}
test('real shared-wall preview is immutable, communicates draft scope and supports zero-write undo/cancel',()=>{
 const f=fixture(),e=f.editor;assert.equal(e.open(),true);assert.match(e.notice.textContent,/1.*1/);assert.equal(e.applyButton.disabled,true);
 f.select();assert.equal(e.preview(),true);assert.equal(e.previewResult.layout.rooms[1].openings.length,1);assert.equal(f.layout.rooms[1].openings.length,0);assert.equal(f.writes,0);assert.match(e.previewSummary.textContent,/尚未应用/);
 assert.equal(e.revert(),true);assert.equal(e.previewResult,null);assert.equal(e.applyButton.disabled,true);assert.equal(e.close(),true);assert.equal(f.writes,0);assert.deepEqual(f.layout,f.original);
});
test('task renders names and diagnostics as text and never accepts conflict or ambiguous fixes',()=>{
 const f=fixture({conflict:true}),e=f.editor;e.open();assert.ok(e.issues().every(i=>!i.repairable));assert.ok(e.checkboxes.every(c=>c.disabled));
 for(const issue of e.issues())assert.equal(e.select(issue.id,true),false);assert.equal(e.preview(),false);assert.equal(f.writes,0);
 const all=[];const walk=n=>{all.push(n);for(const child of n.children)walk(child);};walk(e.dialog);assert.ok(all.every(n=>!Object.hasOwn(n,'innerHTML')));assert.ok(all.some(n=>n.textContent.includes('<Synthetic')));e.dispose();
});
test('shared unsaved guard preserves repair preview until explicit discard',()=>{
 const f=fixture(),e=f.editor;e.open();f.select();e.preview();assert.equal(e.close(),false);assert.equal(f.confirmations,1);assert.ok(e.dialog?.open);assert.ok(e.previewResult);
 f.discard();assert.equal(e.close(),true);assert.equal(e.dialog,null);assert.equal(e.previewResult,null);assert.equal(f.writes,0);
});
test('locating and opening the original editor close this task first and preserve preview without writing',()=>{
 const f=fixture(),e=f.editor;e.open();const issue=f.select();e.preview();assert.equal(e.locate(issue),true);assert.equal(f.located[0].dialogOpen,false);assert.ok(e.previewResult);assert.equal(f.writes,0);
 e.open();assert.ok(e.previewResult);assert.equal(e.locate(issue,true),true);assert.equal(f.opening[0].dialogOpen,false);assert.equal(f.opening[0].issue.source.roomId,'a');assert.equal(f.writes,0);e.dispose();
});
test('changed revision or same-revision geometry refuses stale application and refresh is explicit',async()=>{
 const f=fixture(),e=f.editor;e.open();f.select();e.preview();f.layout={...f.layout,revision:8};assert.equal(await e.apply(),false);assert.equal(f.writes,0);assert.ok(e.previewResult);assert.match(e.dialog.lastError,/户型已更新/);
 assert.equal(e.refresh(),true);assert.equal(e.baseRevision,8);assert.equal(e.selected.size,0);f.select();e.preview();f.layout.rooms[0].openings[0].offset=.6;
 assert.equal(await e.apply(),false);assert.equal(f.writes,0);assert.ok(e.previewResult);e.dispose();
});
test('failed apply keeps selection and preview, busy prevents duplicates, success submits one versioned draft',async()=>{
 let resolve,reject,received;const f=fixture({onApply:(next,revision,context)=>{received={next,revision,context};return new Promise((yes,no)=>{resolve=yes;reject=no;});}}),e=f.editor;
 e.open();const issue=f.select();e.preview();const saving=e.apply();assert.equal(e.busy,true);assert.equal(e.close(),false);assert.equal(e.select(issue.id,false),false);assert.equal(await e.apply(),false);assert.equal(f.writes,1);
 reject(Error('Synthetic save failure'));assert.equal(await saving,false);assert.ok(e.previewResult);assert.equal(e.selected.has(issue.id),true);assert.match(e.dialog.lastError,/Synthetic save failure/);
 const retry=e.apply();assert.equal(f.writes,2);assert.equal(received.revision,7);assert.equal(typeof received.context.assertCurrent,'function');assert.equal(received.next.rooms[1].openings.length,1);resolve(true);
 assert.equal(await retry,true);assert.equal(e.dialog,null);assert.equal(e.previewResult,null);assert.match(f.statuses.at(-1)[0],/布局草稿/);assert.deepEqual(f.layout,f.original);
});
test('inactive and hidden tasks cannot preview or apply and a failed refresh does not lose prior input',async()=>{
 const f=fixture(),e=f.editor;e.open();const issue=f.select();e.preview();const preview=e.previewResult;f.active=false;assert.equal(await e.apply(),false);assert.equal(e.select(issue.id,false),false);f.active=true;f.doc.hidden=true;assert.equal(await e.apply(),false);f.doc.hidden=false;
 const analyze=e.analyze;e.analyze=()=>{throw Error('Synthetic unavailable');};assert.equal(e.refresh(),false);assert.equal(e.previewResult,preview);assert.equal(e.selected.has(issue.id),true);assert.equal(f.writes,0);e.analyze=analyze;e.dispose();
});
