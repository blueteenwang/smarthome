import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
function fixture(width=0){
 let doc;
 class Node {
  constructor(tag='div'){this.tagName=tag.toUpperCase();this.dataset={};this.attributes={};this.children=[];this.listeners={};this.hidden=false;this.disabled=false;this.open=false;this.style={};this.ownerDocument=doc;this.className='';this.isConnected=true;this.classList={contains:c=>this.className.split(/\s+/).includes(c),add:(...c)=>{this.className=[...new Set([...this.className.split(/\s+/),...c])].join(' ')},remove:c=>{this.className=this.className.split(/\s+/).filter(x=>x!==c).join(' ')}};}
  setAttribute(k,v){this.attributes[k]=String(v);if(k==='class')this.className=String(v);if(k.startsWith('data-'))this.dataset[k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=String(v);}
  getAttribute(k){return this.attributes[k]??null;}
  removeAttribute(k){delete this.attributes[k];}
  append(...nodes){for(const n of nodes){n.remove();n.parentNode=n.parentElement=this;this.children.push(n);}}
  prepend(...nodes){for(const n of [...nodes].reverse()){n.remove();n.parentNode=n.parentElement=this;this.children.unshift(n);}}
  before(n){const p=this.parentNode;if(!p)return;n.remove();n.parentNode=n.parentElement=p;p.children.splice(p.children.indexOf(this),0,n);}
  after(n){const p=this.parentNode;if(!p)return;n.remove();n.parentNode=n.parentElement=p;p.children.splice(p.children.indexOf(this)+1,0,n);}
  remove(){if(this.parentNode){const p=this.parentNode;p.children.splice(p.children.indexOf(this),1);}this.parentNode=this.parentElement=null;}
  contains(n){for(;n;n=n.parentNode)if(n===this)return true;return false;}
  matches(selector){return selector.split(',').some(raw=>{const s=raw.trim(),tag=s.match(/^[\w-]+/)?.[0];if(tag&&tag.toUpperCase()!==this.tagName)return false;for(const m of s.matchAll(/\.([\w-]+)/g))if(!this.classList.contains(m[1]))return false;for(const m of s.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)){if(m[1]==='open'){if(!this.open)return false;}else if(m[2]!==undefined?this.getAttribute(m[1])!==m[2]:this.getAttribute(m[1])===null)return false;}return true;});}
  closest(s){for(let n=this;n;n=n.parentNode)if(n.matches(s))return n;return null;}
  querySelectorAll(s){const result=[];for(const c of this.children){if(c.tagName!=='#COMMENT'&&c.matches(s))result.push(c);result.push(...c.querySelectorAll(s));}return result;}
  querySelector(s){return this.querySelectorAll(s)[0]||null;}
  addEventListener(k,fn){(this.listeners[k]??=[]).push(fn);}
  emit(k,e={}){for(const fn of this.listeners[k]||[])fn(e);}
  focus(){doc.activeElement=this;}
  scrollIntoView(){this.scrolled=true;}
  set innerHTML(html){this.children=[];const stack=[this];for(const m of html.matchAll(/<\/?([\w-]+)([^>]*)>/g)){if(m[0].startsWith('</')){stack.pop();continue;}const n=new Node(m[1]);for(const a of m[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g))n.setAttribute(a[1],a[2]??'');stack.at(-1).append(n);if(!['input','br','hr','img'].includes(m[1]))stack.push(n);}}
 }
 const media=[];
 doc={defaultView:{matchMedia(query){const row={matches:width>=Number(query.match(/\d+/)[0]),listeners:[],addEventListener(type,fn){this.listeners.push(fn);}};media.push(row);return row;}},activeElement:null,listeners:{},createElement:tag=>new Node(tag),createComment:()=>new Node('#comment'),addEventListener(k,fn){(this.listeners[k]??=[]).push(fn);},querySelector(s){return root.matches(s)?root:root.querySelector(s);}};
 const root=new Node(),workspace=new Node();workspace.className='h3-workspace';root.append(workspace);const original=new Node();workspace.append(original);
 const controls=new Map();for(const key of ['edit','more','menu','immersive','schemes','overview','perspective','top','fit','labelsButton','planVisible','daylight','lightingAppearance','cut','aux','refresh','performance']){const n=new Node(key==='daylight'?'select':'button');n.setAttribute('data-h3',key);n.onclick=()=>key;original.append(n);controls.set(key,n);}
 const header=new Node();header.className='rx-header';const extra=new Node('details');extra.className='rx-extra-views';const extraSummary=new Node('summary'),scan=new Node('button');scan.setAttribute('data-mode','scan');extra.append(extraSummary,scan);header.append(extra);original.append(header);
 const nodes=new Map();for(const name of ['analyze','cancel','place']){const n=new Node('button');n.setAttribute('data-rx-'+name,'');original.append(n);nodes.set('[data-rx-'+name+']',n);}
 const list=new Node('details');list.append(new Node('summary'));original.append(list);nodes.set('.rx-devices',list);
 const importButton=new Node('button');original.append(importButton);const videoToolbar=new Node(),calibration=new Node('button');original.append(videoToolbar,calibration);
 const taskCalls=[];doc.body=root;const HomeUI={open(dialog,trigger){dialog.open=true;taskCalls.push({dialog,trigger});trigger?.focus();},close(dialog){dialog.open=false;}};
 const realm=vm.createContext({document:doc,HomeUI});vm.runInContext(source+'\nthis.App=Home3DApp;',realm);
 const experience={roomId:'fiction-room',mode:'3d',state:{photos:[{}],job:null},header,q:s=>nodes.get(s),video:{toolbar:videoToolbar},spatialCalibrationButton:calibration,scan:{q:()=>importButton}};
 const app=Object.assign(Object.create(realm.App.prototype),{familyNavigationBound:true,root,experience,layout:{rooms:[{id:'fiction-room'}]},familyPresentation:'plan',busy:false,edit:false,el:k=>controls.get(k),openDeviceSearch(){this.searches=(this.searches||0)+1;}});
 return {app,root,doc,workspace,original,controls,nodes,experience,importButton,taskCalls,media};
}

test('repeated toolbar sync moves original handlers once and restores every original owner when editing or previewing',()=>{
 const f=fixture(),parent=new Map([...f.controls.values()].map(n=>[n,n.parentNode])),handlers=new Map([...f.controls.values()].map(n=>[n,n.onclick]));
 f.app.syncSpaceToolbar();const state=f.app.spaceToolbar,moveCount=state.moves.size;
 for(let i=0;i<20;i++)f.app.syncSpaceToolbar();
 assert.equal(f.root.querySelectorAll('.h3-space-toolbar').length,1);assert.equal(state.moves.size,moveCount);
 for(const [n,fn]of handlers)assert.equal(n.onclick,fn);
 f.app.edit=true;f.app.syncSpaceToolbar();assert.equal(state.node.hidden,true);
 for(const [n,p]of parent)assert.equal(n.parentNode,p,n.dataset.h3);
 f.app.edit=false;f.app.syncSpaceToolbar();assert.equal(state.node.hidden,false);
 f.app.previewInfo={};f.app.syncSpaceToolbar();assert.equal(state.node.hidden,true);for(const [n,p]of parent)assert.equal(n.parentNode,p);
});

test('scope changes hide 3D-only affordances and device entry respects transitions without duplicating the original list',()=>{
 const f=fixture();f.app.syncSpaceToolbar();const state=f.app.spaceToolbar,device=state.node.querySelector('[data-space-devices]');device.onclick();assert.equal(f.app.searches,1);
 f.app.experience.mode='live';f.app.familyPresentation='live';f.app.syncSpaceToolbar();assert.equal(state.views.hidden,true);assert.equal(state.node.querySelector('[data-space-lighting]').hidden,true);assert.equal(device.getAttribute('aria-label'),'本空间设备');device.onclick();assert.equal(f.nodes.get('.rx-devices').open,true);
 f.app.familyTransition=123;f.app.syncSpaceToolbar();assert.equal(device.disabled,true);device.onclick();assert.equal(f.nodes.get('.rx-devices').open,true);
 f.app.familyTransition=null;f.app.familyPresentation='scan';f.app.syncSpaceToolbar();assert.equal(f.importButton.parentNode,state.node.querySelector('.h3-space-more-menu'));
});

test('native menu escape and outside pointer dismissal keep selection intact and restore a visible summary',()=>{
 const f=fixture();f.app.selected={type:'device',id:'light.fiction'};f.app.syncSpaceToolbar();const {node,views,more}=f.app.spaceToolbar;
 more.open=true;more.emit('toggle');views.open=true;views.emit('toggle');assert.equal(more.open,false);
 let prevented=false,stopped=false;node.emit('keydown',{key:'Escape',preventDefault(){prevented=true;},stopPropagation(){stopped=true;}});
 assert.equal(views.open,false);assert.equal(f.doc.activeElement,views.querySelector('summary'));assert.ok(prevented&&stopped);assert.equal(f.app.selected.id,'light.fiction');
 more.open=true;for(const fn of f.doc.listeners.pointerdown||[])fn({target:f.original});assert.equal(more.open,false);
});

test('unavailable room media cannot resurrect analysis or placement controls from an earlier successful view',()=>{
 const f=fixture();f.app.familyPresentation='photo';f.app.experience.mode='photo';f.app.experience.viewUnavailable=true;f.app.experience.state=null;
 f.nodes.get('[data-rx-place]').hidden=true;f.nodes.get('[data-rx-analyze]').hidden=true;f.nodes.get('[data-rx-cancel]').hidden=true;
 f.app.syncSpaceToolbar();assert.equal(f.nodes.get('[data-rx-place]').hidden,true);assert.equal(f.nodes.get('[data-rx-analyze]').hidden,true);assert.equal(f.nodes.get('[data-rx-cancel]').hidden,true);
});


test('opening the original room device list refreshes visibility-dependent controls after details becomes visible',()=>{
 const f=fixture(),list=f.nodes.get('.rx-devices');let renders=0;
 f.app.experience.mode='live';f.app.familyPresentation='live';
 f.app.experience.renderDevices=()=>{assert.equal(list.open,true);renders++;};
 f.app.syncSpaceToolbar();f.app.spaceToolbar.node.querySelector('[data-space-devices]').onclick();
 assert.equal(list.open,true);assert.equal(renders,1,'closed-list disabled controls must be rebuilt after opening');
});

test('missing camera context cannot show live calibration or video-geometry controls merely because room metadata exists',()=>{
 const f=fixture();f.app.experience.mode='live';f.app.familyPresentation='live';f.app.experience.cameraId=null;f.app.experience.state.cameras=[];
 f.app.syncSpaceToolbar();assert.equal(f.app.experience.video.toolbar.hidden,true);assert.equal(f.app.experience.spatialCalibrationButton.hidden,true);
});

test('more-menu task closure returns focus to its visible summary, but does not steal focus from another modal or later interaction',()=>{
 const f=fixture();f.app.syncSpaceToolbar();const state=f.app.spaceToolbar,schemes=f.controls.get('schemes');
 state.more.open=true;state.node.emit('click',{target:schemes});assert.equal(state.more.open,false);
 for(const fn of f.doc.listeners['task-closed']||[])fn({});assert.equal(f.doc.activeElement,state.more.querySelector('summary'));
 const dialog=f.doc.createElement('dialog');dialog.open=true;f.root.append(dialog);const inside=f.doc.createElement('button');dialog.append(inside);inside.focus();
 state.more.open=true;state.node.emit('click',{target:schemes});for(const fn of f.doc.listeners['task-closed']||[])fn({});assert.equal(f.doc.activeElement,inside);
 dialog.open=false;const outside=f.doc.createElement('button');f.root.append(outside);outside.focus();for(const fn of f.doc.listeners.focusin||[])fn({target:outside});
 for(const fn of f.doc.listeners['task-closed']||[])fn({});assert.equal(f.doc.activeElement,outside);
});


test('valid camera context retains live actions without overriding the original asynchronous disabled state',()=>{
 const f=fixture();f.app.familyPresentation='live';f.experience.mode='live';f.experience.cameraId='fiction-camera';f.experience.state.cameras=[{id:'fiction-camera'}];
 f.experience.spatialCalibrationButton.disabled=true;f.app.syncSpaceToolbar();assert.equal(f.experience.video.toolbar.hidden,false);assert.equal(f.experience.spatialCalibrationButton.hidden,false);assert.equal(f.experience.spatialCalibrationButton.disabled,true);
 f.experience.state.cameras=[];f.app.syncSpaceToolbar();assert.equal(f.experience.video.toolbar.hidden,true);assert.equal(f.experience.spatialCalibrationButton.hidden,true);
});

test('lighting dialog reuses its menu trigger and restores focus to the visible more summary',()=>{
 const f=fixture();f.app.lightingAppearance={strength:1,warmth:0};f.app.scene={cb:{}};f.app.syncSpaceToolbar();f.app.openLightingAppearance();
 const [{dialog,trigger}]=f.taskCalls;assert.equal(trigger,f.controls.get('lightingAppearance'));assert.equal(trigger.parentNode,f.app.spaceToolbar.node.querySelector('.h3-space-more-menu'));
 assert.equal(f.app.spaceToolbar.more.contains(trigger),true);assert.equal(dialog.open,true);assert.equal(f.app.scene.cb.lightingDialog,dialog);
 f.app.spaceToolbar.node.emit('click',{target:trigger});dialog.open=false;for(const fn of f.doc.listeners['task-closed']||[])fn({});assert.equal(f.doc.activeElement,f.app.spaceToolbar.more.querySelector('summary'));
});

test('the actual layout-scheme open flow can close its menu and returns focus through the shared task-closed boundary',async()=>{
 const f=fixture();f.app.saved={revision:7};f.app.scene={setActive(){}};f.app.syncSpaceToolbar();
 const schemeSource=fs.readFileSync(new URL('../home3d/layout-schemes.mjs',import.meta.url),'utf8').replace(/^export /gm,'');
 const realm=vm.createContext({structuredClone,document:f.doc,HomeUI:{open(dialog,trigger){dialog.open=true;f.taskCalls.push({dialog,trigger});}}});
 vm.runInContext(schemeSource+'\nthis.Schemes=LayoutSchemes;',realm);
 const schemes=new realm.Schemes({app:f.app,createScene:()=>assert.fail('opening must use existing scheme lifecycle')});
 schemes.mount=()=>{schemes.dialog=f.doc.createElement('dialog');f.root.append(schemes.dialog);};schemes.library=()=>{};schemes.load=async()=>{};
 const trigger=f.controls.get('schemes');trigger.onclick=()=>schemes.open(trigger);
 f.app.spaceToolbar.more.open=true;const pending=trigger.onclick();f.app.spaceToolbar.node.emit('click',{target:trigger});await pending;
 assert.equal(f.taskCalls.at(-1).trigger,trigger);assert.equal(f.app.spaceToolbar.more.open,false);assert.equal(schemes.dialog.open,true);
 schemes.dialog.open=false;trigger.focus();for(const fn of f.doc.listeners['task-closed']||[])fn({});
 assert.equal(f.doc.activeElement,f.app.spaceToolbar.more.querySelector('summary'));
});


test('browse toolbar keeps only view, immersive and more at the surface and preserves moved actions',()=>{
 const f=fixture();f.app.syncSpaceToolbar();const {node,more}=f.app.spaceToolbar;
 const device=node.querySelector('[data-space-devices]');assert.equal(device.parentNode,node.querySelector('[data-space-quick]'));assert.equal(f.controls.get('lightingAppearance').parentNode,node.querySelector('.h3-space-more-menu'));
 assert.equal(node.children.filter(e=>e.tagName!=='#COMMENT'&&!e.hidden&&e.tagName!=='SPAN').length,2,'only view and more menus are direct visible controls');
 assert.equal(node.querySelector('[data-space-lighting]').hidden,true);assert.equal(f.controls.get('immersive').textContent,'⛶');assert.equal(f.controls.get('immersive').title,'进入沉浸视图');
 f.app.root.dataset.immersive='true';f.app.syncSpaceToolbar();assert.equal(f.controls.get('immersive').textContent,'↙');assert.equal(f.controls.get('immersive').title,'退出沉浸视图');
 more.open=true;device.onclick();node.emit('click',{target:device});assert.equal(f.app.searches,1);assert.equal(more.open,false);
});


test('expanded and medium toolbars keep frequent original controls visible and return them to overflow at compact width',()=>{
 const f=fixture(1280);f.app.syncSpaceToolbar();const state=f.app.spaceToolbar,quick=state.node.querySelector('[data-space-quick]'),more=state.node.querySelector('.h3-space-more-menu'),device=state.node.querySelector('[data-space-devices]');
 assert.equal(device.parentNode,quick);assert.equal(f.controls.get('lightingAppearance').parentNode,quick);assert.equal(f.controls.get('edit').parentNode,quick);assert.equal(device.textContent,'查找设备');
 const handler=f.controls.get('edit').onclick;for(let i=0;i<20;i++)f.app.syncSpaceToolbar();assert.equal(f.media.length,2);assert.equal(f.controls.get('edit').onclick,handler);
 state.wide.matches=false;f.media[1].listeners[0]();assert.equal(device.parentNode,quick);assert.equal(f.controls.get('edit').parentNode,more);
 state.medium.matches=false;f.media[0].listeners[0]();assert.equal(device.parentNode,quick);assert.equal(f.controls.get('lightingAppearance').parentNode,more);assert.equal(state.node.querySelectorAll('[data-space-devices]').length,1);
 f.app.edit=true;f.app.syncSpaceToolbar();assert.equal(f.controls.get('edit').parentNode,f.original);assert.equal(f.controls.get('lightingAppearance').parentNode,f.original);
});

test('moving a focused quick action into closed More restores a visible focus target without stealing dialog focus',()=>{
 const f=fixture(1280);f.app.syncSpaceToolbar();const state=f.app.spaceToolbar,lighting=f.controls.get('lightingAppearance'),summary=state.more.querySelector('summary');lighting.focus();state.medium.matches=false;f.media[0].listeners[0]();assert.equal(lighting.parentNode,state.node.querySelector('.h3-space-more-menu'));assert.equal(f.doc.activeElement,summary);assert.equal(state.more.open,false);
 state.medium.matches=true;f.media[0].listeners[0]();lighting.focus();const originalQuery=f.doc.querySelector;f.doc.querySelector=selector=>selector.includes('dialog[open]')?{}:originalQuery.call(f.doc,selector);state.medium.matches=false;f.media[0].listeners[0]();assert.equal(f.doc.activeElement,lighting,'an open task retains its own focus management');
 f.doc.querySelector=originalQuery;f.app.edit=true;f.app.syncSpaceToolbar();assert.equal(lighting.parentNode,f.original);assert.equal(f.doc.activeElement,lighting);
});
